// ============================================================
// POST /api/v1/push/ai-chat end to end against a real Postgres, with the
// "customer is waiting" alerts it raises. Only messages that leave the
// building are stubbed. Runs ONLY against a database named *_test.
// ============================================================

import { afterAll, afterEach, beforeAll, beforeEach, describe as vitestDescribe, expect, it, vi } from "vitest";

const out = vi.hoisted(() => ({ wa: vi.fn(), bell: vi.fn(), email: vi.fn() }));
vi.mock("@/../auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/integrations/whatsapp", () => ({ sendWhatsApp: out.wa }));
vi.mock("@/lib/notify", () => ({ notify: vi.fn(), notifyAwait: out.bell, writeInAppNotification: vi.fn() }));
vi.mock("@/lib/integrations/weflux-crm", () => ({ pushLeadToWeflux: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/crm/lead-assigned-email", () => ({ sendLeadAssignedEmail: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/email", async (orig) => ({ ...(await orig<object>()), sendEmail: out.email }));

import { prisma } from "@/lib/prisma";
import { POST } from "@/app/api/v1/push/ai-chat/route";
import { generatePushKey } from "../keys";
import { sweepWaitingCustomers, openWaitFor } from "@/lib/front-desk/waiting.server";
import { addWorkingMinutes } from "@/lib/crm/working-hours";

const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
const describe = vitestDescribe.skipIf(!dbName.endsWith("_test"));

const U = Date.now();
const phone = (n: number) => `919${String(U).slice(-7)}${String(n).padStart(2, "0")}`;
const ids = { owner: "", head: "", key: "" };
let key = "";
let savedRules: { salesHeadId: string | null } | null = null;

async function push(body: Record<string, unknown>, bearer = key) {
  const res = await POST(
    new Request("https://app.theveloriagrand.com/api/v1/push/ai-chat", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${bearer}`, "x-forwarded-proto": "https" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const leadsOf = (n: number) =>
  prisma.lead.findMany({ where: { contact: { phone: `+${phone(n)}` } }, orderBy: { createdAt: "asc" } });
const waitsOf = (leadId: string) => prisma.chatHandover.findMany({ where: { leadId } });
const until = async (ok: () => Promise<boolean>) => {
  for (let i = 0; i < 300 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 50));
};

describe("AI chat push", { timeout: 20_000 }, () => {
  beforeAll(async () => {
    const mk = (name: string) =>
      prisma.user.create({ data: { name, email: `${name.toLowerCase()}-${U}@example.test`, role: "SALES_HEAD", isActive: true, phone: "9000000001" } });
    ids.owner = (await mk("Owner")).id;
    ids.head = (await mk("Head")).id;
    savedRules = await prisma.leadRules.findUnique({ where: { id: "default" }, select: { salesHeadId: true } });
    await prisma.leadRules.upsert({ where: { id: "default" }, create: { id: "default", salesHeadId: ids.head }, update: { salesHeadId: ids.head } });
    const k = generatePushKey();
    key = k.raw;
    const row = await prisma.apiKey.create({
      data: { name: `ai-chat ${U}`, keyHash: k.hash, prefix: k.prefix, createdById: ids.owner, scopes: ["leads:create", "leads:update"], source: "whatsapp_ai" },
    });
    await prisma.apiKey.update({ where: { id: row.id }, data: { lineageId: row.id } });
    ids.key = row.id;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    out.wa.mockResolvedValue({ success: true, messageId: "w" });
    out.bell.mockResolvedValue(undefined);
    out.email.mockResolvedValue({ success: true });
    vi.stubEnv("AI_CHAT_LEADS_MODE", "on");
    vi.stubEnv("CUSTOMER_WAITING_MODE", "on");
    vi.stubEnv("CUSTOMER_WAITING_WHATSAPP_TEMPLATE", "customer_waiting");
    vi.stubEnv("WHATSAPP_PREVIEW_TO", "owner@example.test");
  });

  afterAll(async () => {
    const leads = await prisma.lead.findMany({ where: { contact: { phone: { startsWith: `+919${String(U).slice(-7)}` } } }, select: { id: true } });
    await prisma.chatHandover.deleteMany({ where: { leadId: { in: leads.map((l) => l.id) } } });
    await prisma.leadRules.update({ where: { id: "default" }, data: { salesHeadId: savedRules?.salesHeadId ?? null } });
    await prisma.$disconnect();
  });

  it("makes a WhatsApp lead with an owner, and sends the customer nothing", async () => {
    const r = await push({ phone: phone(1), name: "Asha Rao", event_type: "wedding", event_date: "14th February 2028", guests: "around 300", area: "Hebbal", visit_day: "Saturday", needs_person: "no" });
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body)).not.toMatch(/lead_id|contact/);
    const [lead] = await leadsOf(1);
    expect(lead).toMatchObject({ source: "WHATSAPP", status: "NEW", eventType: "Wedding", guestCount: 300, area: "HEBBAL" });
    expect(lead!.eventDate?.toISOString().slice(0, 10)).toBe("2028-02-14");
    expect(lead!.firstContactDue).not.toBeNull();
    expect(lead!.description).toContain("Wants to visit: Saturday");
    // The intake runs after the answer: wait for it, then check nothing reached the customer.
    await until(async () => !!(await prisma.leadFirstResponse.findUnique({ where: { leadId: lead!.id } })));
    expect(await prisma.leadFirstResponse.findUnique({ where: { leadId: lead!.id } })).toMatchObject({ status: "SKIPPED" });
    expect(out.wa.mock.calls.filter(([a]) => String(a.to).includes(phone(1).slice(2)))).toEqual([]);
    expect(await waitsOf(lead!.id)).toEqual([]);
  });

  it("keeps one lead while the customer changes their mind, and never overwrites", async () => {
    await push({ phone: phone(2), name: "Ravi", event_type: "Birthday", event_date: "2028-03-10" });
    expect((await push({ phone: phone(2), event_type: "Reception", event_date: "2028-03-11", guests: "120" })).status).toBe(200);
    const leads = await leadsOf(2);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ eventType: "Birthday Party", guestCount: 120 });
    expect(leads[0]!.eventDate?.toISOString().slice(0, 10)).toBe("2028-03-10");
  });

  it("two sends at the same moment make one lead", async () => {
    await Promise.all([push({ phone: phone(3), name: "Two" }), push({ phone: phone(3), name: "Two" })]);
    expect(await leadsOf(3)).toHaveLength(1);
  });

  it("a number marked not a customer makes no lead", async () => {
    const phoneKey = phone(4).slice(2);
    await prisma.nonCustomerNumber.create({ data: { phoneKey, kind: "VENDOR" } });
    expect((await push({ phone: phone(4), name: "Decor", needs_person: true })).status).toBe(200);
    expect(await leadsOf(4)).toHaveLength(0);
    await prisma.nonCustomerNumber.delete({ where: { phoneKey } });
  });

  it("preview emails the owner and saves nothing; off refuses", async () => {
    vi.stubEnv("AI_CHAT_LEADS_MODE", "preview");
    expect((await push({ phone: phone(5), name: "Pre" })).status).toBe(200);
    expect(out.email).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(out.email.mock.calls)).not.toContain(phone(5).slice(2));
    vi.stubEnv("AI_CHAT_LEADS_MODE", "off");
    expect((await push({ phone: phone(5), name: "Off" })).status).toBe(503);
    expect(await leadsOf(5)).toHaveLength(0);
  });

  it("refuses a missing phone, a wrong key, and a key for another source", async () => {
    expect((await push({ name: "No phone" })).status).toBe(422);
    expect((await push({ phone: phone(6) }, generatePushKey().raw)).status).toBe(401);
    const k = generatePushKey();
    await prisma.apiKey.create({ data: { name: `other ${U}`, keyHash: k.hash, prefix: k.prefix, createdById: ids.owner, scopes: ["leads:create"], source: "meta_ads" } });
    expect((await push({ phone: phone(6) }, k.raw)).status).toBe(403);
    expect(await leadsOf(6)).toHaveLength(0);
  });

  describe("customer is waiting", () => {
    async function waiting(n: number) {
      // The lead first, its owner settled by hand (routing depends on the test
      // database's rules), and only then the request: one alert, nothing racing it.
      await push({ phone: phone(n), name: "Meera", needs_person: "no" });
      const [lead] = await leadsOf(n);
      await until(async () => !!(await prisma.leadFirstResponse.findUnique({ where: { leadId: lead!.id } })));
      await prisma.lead.update({ where: { id: lead!.id }, data: { assignedToId: ids.owner } });
      vi.clearAllMocks();
      await push({ phone: phone(n), needs_person: "yes", reason: "Wants a discount" });
      await until(async () => template().length > 0 && !!(await waitsOf(lead!.id))[0]?.alertedAt);
      return lead!;
    }
    // A wait left open by one test must not be swept up by the next.
    afterEach(() => prisma.chatHandover.updateMany({ where: { answeredAt: null }, data: { answeredAt: new Date() } }));
    const template = () => out.wa.mock.calls.map(([a]) => a).filter((a) => a.template === "customer_waiting");

    it("tells the owner once, however often they ask", async () => {
      const lead = await waiting(10);
      await push({ phone: phone(10), needs_person: true });
      await new Promise((r) => setTimeout(r, 300));
      expect(await waitsOf(lead.id)).toHaveLength(1);
      expect(template()).toHaveLength(1);
      expect(Object.keys(template()[0].params)).toEqual(["1", "2", "3", "4", "5"]);
      expect(out.bell.mock.calls.filter(([a]) => a.metadata?.kind === "CUSTOMER_WAITING")).toHaveLength(1);
      expect(JSON.stringify([out.bell.mock.calls, template()])).not.toContain(phone(10).slice(2));
      expect(await openWaitFor(lead.id, lead.contactId)).toMatchObject({ reason: "Wants a discount" });
    });

    it("tells the Head of Sales once after 10 working minutes, not before", async () => {
      const lead = await waiting(11);
      const told = (await waitsOf(lead.id))[0]!.alertedAt!;
      const due = addWorkingMinutes(told, 10);
      vi.clearAllMocks();
      await sweepWaitingCustomers(new Date(due.getTime() - 1000));
      expect((await waitsOf(lead.id))[0]!.escalatedAt).toBeNull();
      await Promise.all([sweepWaitingCustomers(due), sweepWaitingCustomers(due)]);
      await sweepWaitingCustomers(new Date(due.getTime() + 60_000));
      const toHead = out.bell.mock.calls.filter(([a]) => a.userId === ids.head && a.metadata?.leadId === lead.id);
      expect(toHead).toHaveLength(1);
      expect(toHead[0]![0].message).toContain("Owner has not replied yet");
    });

    it("a note on the lead counts as answered", async () => {
      const lead = await waiting(12);
      await prisma.crmNote.create({ data: { leadId: lead.id, body: "Replied", authorId: ids.owner } });
      expect(await openWaitFor(lead.id, lead.contactId)).toBeNull();
      await sweepWaitingCustomers(new Date(Date.now() + 20 * 60 * 60_000));
      expect((await waitsOf(lead.id))[0]).toMatchObject({ answeredVia: "note", escalatedAt: null });
    });

    it("tries again when no channel got through", async () => {
      const lead = await waiting(13);
      await prisma.chatHandover.updateMany({ where: { leadId: lead.id }, data: { alertedAt: null, alertedToId: null } });
      out.bell.mockRejectedValueOnce(new Error("down"));
      out.wa.mockResolvedValueOnce({ success: false, error: "down" });
      await sweepWaitingCustomers();
      expect((await waitsOf(lead.id))[0]!.alertedAt).toBeNull();
      await sweepWaitingCustomers();
      expect((await waitsOf(lead.id))[0]!.alertedAt).not.toBeNull();
    });
  });
});
