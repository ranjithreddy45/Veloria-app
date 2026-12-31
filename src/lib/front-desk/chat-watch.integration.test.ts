// ============================================================
// The chat watch against a real Postgres, with AiSensy's look-up and every
// outgoing message stubbed. Runs ONLY against a database named *_test.
// ============================================================

import { afterAll, beforeAll, beforeEach, describe as vitestDescribe, expect, it, vi } from "vitest";

const out = vi.hoisted(() => ({ wa: vi.fn(), bell: vi.fn(), email: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/integrations/whatsapp", () => ({ sendWhatsApp: out.wa }));
vi.mock("@/lib/notify", () => ({ notify: vi.fn(), notifyAwait: out.bell, writeInAppNotification: vi.fn() }));
vi.mock("@/lib/email", async (orig) => ({ ...(await orig<object>()), sendEmail: out.email, isEmailConfigured: () => true }));

import { prisma } from "@/lib/prisma";
import { istDayWindow } from "@/lib/home/ist";
import { AiSensyError } from "@/lib/whatsapp/aisensy/client";
import { chatsForReport, loadChats } from "./chat-list.server";
import { watchWhatsAppChats } from "./chat-watch.server";
import { sweepWaitingCustomers } from "./waiting.server";

const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
const describe = vitestDescribe.skipIf(!dbName.endsWith("_test"));

const U = Date.now();
const phone = (n: number) => `+918${String(U).slice(-7)}${String(n).padStart(2, "0")}`;
/** Midday in India today: inside working hours. */
const NOON = new Date(istDayWindow(new Date()).start.getTime() + 12 * 3_600_000);
const min = (n: number) => new Date(NOON.getTime() + n * 60_000);

const said = new Map<string, Record<string, unknown>>();
const asked = vi.fn(async (p: string) => (said.get(p) ?? null) as never);
const api = { getContactByMobile: asked };
const record = (customer: Date, last: Date, extra: object = {}) => ({ last_active: customer.getTime(), last_message: last.toISOString(), is_requesting: null, is_intervened: false, is_closed: false, ...extra });

const ids = { owner: "", head: "" };
let savedHead: string | null = null;
let n = 0;

async function lead(extra: object = {}) {
  const p = phone(++n);
  const contact = await prisma.contact.create({ data: { firstName: `Guest${n}`, lastName: "", phone: p } });
  const row = await prisma.lead.create({ data: { title: `Chat ${U}-${n}`, contactId: contact.id, source: "WEBSITE", status: "NEW", assignedToId: ids.owner, createdById: ids.owner, ...extra } });
  return { id: row.id, contactId: contact.id, phone: p };
}
const stateOf = (l: { phone: string }) => prisma.whatsAppChatState.findUnique({ where: { phoneKey: l.phone.slice(-10) } });
const waitsOf = (l: { id: string }) => prisma.chatHandover.findMany({ where: { leadId: l.id } });
const bellsTo = (id: string) => out.bell.mock.calls.filter((c) => JSON.stringify(c).includes(id)).length;

describe("chat watch", { timeout: 30_000 }, () => {
  beforeAll(async () => {
    const mk = (name: string) => prisma.user.create({ data: { name, email: `cw-${name.toLowerCase()}-${U}@example.test`, role: "SALES_HEAD", isActive: true, phone: "9000000001" } });
    ids.owner = (await mk("Owner")).id;
    ids.head = (await mk("Head")).id;
    savedHead = (await prisma.leadRules.findUnique({ where: { id: "default" }, select: { salesHeadId: true } }))?.salesHeadId ?? null;
    await prisma.leadRules.upsert({ where: { id: "default" }, create: { id: "default", salesHeadId: ids.head }, update: { salesHeadId: ids.head } });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    out.wa.mockResolvedValue({ success: true, messageId: "w" });
    out.bell.mockResolvedValue(undefined);
    out.email.mockResolvedValue({ success: true });
    vi.stubEnv("CHAT_WATCH_MODE", "on");
    vi.stubEnv("CUSTOMER_WAITING_MODE", "on");
    vi.stubEnv("CUSTOMER_WAITING_WHATSAPP_TEMPLATE", "customer_waiting");
    vi.stubEnv("WHATSAPP_PREVIEW_TO", "owner@example.test");
  });
  afterAll(async () => {
    const leads = await prisma.lead.findMany({ where: { title: { startsWith: `Chat ${U}-` } }, select: { id: true } });
    const leadIds = leads.map((l) => l.id);
    await prisma.chatHandover.deleteMany({ where: { leadId: { in: leadIds } } });
    await prisma.whatsAppChatState.deleteMany({});
    await prisma.leadRules.update({ where: { id: "default" }, data: { salesHeadId: savedHead } });
    await prisma.$disconnect();
  });

  it("off or at night: asks nothing", async () => {
    vi.stubEnv("CHAT_WATCH_MODE", "off");
    expect((await watchWhatsAppChats(NOON, api)).skipped).toMatch(/off/);
    vi.stubEnv("CHAT_WATCH_MODE", "on");
    expect((await watchWhatsAppChats(min(-11 * 60), api)).skipped).toMatch(/Outside/);
    expect(asked).not.toHaveBeenCalled();
  });

  it("asked for a person: owner told once, then closed when someone takes the chat over", async () => {
    const l = await lead();
    said.set(l.phone, record(min(-3), min(-2), { is_requesting: min(-3).toISOString() }));
    await watchWhatsAppChats(NOON, api);
    expect(await waitsOf(l)).toMatchObject([{ createdAt: min(-3), reason: "Asked for a person in the WhatsApp chat" }]);
    expect(bellsTo(ids.owner)).toBe(1);
    expect(out.wa.mock.calls.some(([a]) => String(a.to).includes(l.phone.slice(-10)))).toBe(false);

    await watchWhatsAppChats(min(5), api);
    expect(await waitsOf(l)).toHaveLength(1);
    expect(bellsTo(ids.owner)).toBe(1);

    said.set(l.phone, record(min(-3), min(6), { is_intervened: true }));
    await watchWhatsAppChats(min(7), api);
    await sweepWaitingCustomers(min(7));
    expect(await waitsOf(l)).toMatchObject([{ answeredVia: "whatsapp", answeredAt: min(6) }]);
  });

  it("unanswered message: 10 working minutes first, and a call counts as an answer", async () => {
    const [l, called] = [await lead(), await lead()];
    for (const x of [l, called]) said.set(x.phone, record(NOON, NOON));
    await prisma.crmNote.create({ data: { leadId: called.id, body: "Spoke to them", authorId: ids.owner, createdAt: min(4) } });
    await watchWhatsAppChats(min(5), api);
    expect(await waitsOf(l)).toEqual([]);
    said.set(l.phone, record(min(8), min(8))); // "Hello?" does not restart the clock
    await watchWhatsAppChats(min(11), api);
    expect(await waitsOf(l)).toMatchObject([{ createdAt: NOON, reason: "Their last WhatsApp message has no reply" }]);
    expect(await waitsOf(called)).toEqual([]);
  });

  it("never alerts for old requests, hidden leads or marked non-customers", async () => {
    const [old, hidden, vendor] = [await lead(), await lead({ deletedAt: new Date() }), await lead()];
    await prisma.nonCustomerNumber.create({ data: { phoneKey: vendor.phone.slice(-10), kind: "VENDOR", name: "Flowers" } });
    said.set(vendor.phone, record(NOON, NOON, { is_requesting: NOON.toISOString() }));
    const long = min(-20 * 1440);
    said.set(old.phone, record(long, long, { is_requesting: long.toISOString() }));
    said.set(hidden.phone, record(NOON, NOON, { is_requesting: NOON.toISOString() }));
    await watchWhatsAppChats(min(1), api);
    expect(await waitsOf(old)).toEqual([]);
    expect(await waitsOf(vendor)).toEqual([]);
    expect(asked).not.toHaveBeenCalledWith(hidden.phone);
    const { rows } = await loadChats(min(1));
    expect(rows.find((r) => r.leadId === old.id)?.status).toBe("old");
    expect(rows.some((r) => r.leadId === hidden.id)).toBe(false);
  });

  it("preview: one email to the owner per wait, nothing to the team", async () => {
    vi.stubEnv("CHAT_WATCH_MODE", "preview");
    const l = await lead();
    said.set(l.phone, record(min(20), min(21), { is_requesting: min(20).toISOString() }));
    await watchWhatsAppChats(min(22), api);
    await watchWhatsAppChats(min(27), api);
    const mails = out.email.mock.calls.filter((c) => JSON.stringify(c).includes(`Guest${n}`));
    expect(mails).toHaveLength(1);
    expect(JSON.stringify(mails)).not.toContain(l.phone.slice(-10));
    expect(out.bell).not.toHaveBeenCalled();
    expect(await waitsOf(l)).toEqual([]);
    expect(await chatsForReport(min(27))).toBeUndefined();
  });

  it("stops at once when AiSensy says slow down, and changes nothing", async () => {
    const l = await lead();
    asked.mockRejectedValue(new AiSensyError("slow", 429) as never);
    const r = await watchWhatsAppChats(min(30), api);
    expect(r.failed).toBeLessThanOrEqual(4);
    expect(await stateOf(l)).toBeNull();
    asked.mockImplementation(async (p: string) => (said.get(p) ?? null) as never);
  });

  it("a mistyped number is marked checked; the same refusal for a proper number is a failure", async () => {
    const good = await lead();
    const typo = await lead();
    await prisma.contact.update({ where: { id: typo.contactId }, data: { phone: `${typo.phone}7` } });
    asked.mockRejectedValue(new AiSensyError("bad request", 400) as never);
    const r = await watchWhatsAppChats(min(32), api);
    expect(r.failed).toBeGreaterThan(0);
    expect(await stateOf(good)).toBeNull();
    expect(await stateOf({ phone: `${typo.phone}7` })).toMatchObject({ leadId: typo.id, checkedAt: min(32), waitKind: null });
    asked.mockImplementation(async (p: string) => (said.get(p) ?? null) as never);
  });

  it("7 PM report: counted by lead owner", async () => {
    const mine = (await chatsForReport(min(35)))!.find((p) => p.userId === ids.owner)!;
    const { rows } = await loadChats(min(35), ids.owner);
    expect(mine.waiting).toBe(rows.filter((r) => r.status === "waiting").length);
    expect(mine.waiting).toBeGreaterThan(0);
    expect(mine.longest).toBe("35 min");
  });
});
