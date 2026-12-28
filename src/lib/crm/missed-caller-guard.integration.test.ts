// ============================================================
// "A missed caller can't be deleted until called back or marked", through the
// real delete actions and a real Postgres. Runs ONLY against a *_test database.
// ============================================================

import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ id: "" }));
vi.mock("@/../auth", () => ({ auth: async () => ({ user: { id: who.id, name: "Head", role: "SUPER_ADMIN" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

import { prisma } from "@/lib/prisma";
import { bulkDeleteLeads } from "@/actions/bulk.actions";
import { deleteLead } from "@/actions/lead.actions";
import { missedCallersToKeep, MISSED_CALLER_KEPT } from "./missed-caller-guard";

const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
const describe = vitestDescribe.skipIf(!dbName.endsWith("_test"));

const U = Date.now();
const at = (min: number) => new Date(U - 24 * 3_600_000 + min * 60_000);
let n = 0;
const contacts: string[] = [];

async function person() {
  const phone = `+917${String(U).slice(-7)}${String(++n).padStart(2, "0")}`;
  const c = await prisma.contact.create({ data: { firstName: `Caller${n}`, lastName: "", phone } });
  contacts.push(c.id);
  return { id: c.id, phone };
}
const leadFor = (contactId: string, extra: object = {}) =>
  prisma.lead.create({ data: { title: `Guard ${U}`, contactId, source: "PHONE_INQUIRY", status: "NEW", assignedToId: who.id, createdById: who.id, ...extra } });
async function call(contactId: string, min: number, direction: "INBOUND" | "OUTBOUND", disposition: "NO_ANSWER" | "COMPLETED") {
  const comm = await prisma.communication.create({ data: { type: "CALL", direction, content: "call", contactId, createdById: who.id } });
  await prisma.callLog.create({ data: { disposition, communicationId: comm.id, contactId, agentId: who.id, createdAt: at(min) } });
}
/** A caller we missed, nobody rang back. */
async function missed(extra: object = {}) {
  const p = await person();
  await call(p.id, 0, "INBOUND", "NO_ANSWER");
  return { ...p, lead: await leadFor(p.id, extra) };
}
const inTrash = async (id: string) => !!(await prisma.lead.findUnique({ where: { id }, select: { deletedAt: true } }))?.deletedAt;

describe("missed callers and Delete", { timeout: 30_000 }, () => {
  beforeAll(async () => {
    who.id = (await prisma.user.create({ data: { name: "Head", email: `guard-${U}@example.test`, role: "SUPER_ADMIN", isActive: true } })).id;
  });
  afterAll(async () => {
    await prisma.nonCustomerNumber.deleteMany({ where: { name: `Guard ${U}` } });
    await prisma.callLog.deleteMany({ where: { contactId: { in: contacts } } });
    await prisma.communication.deleteMany({ where: { contactId: { in: contacts } } });
    await prisma.lead.deleteMany({ where: { contactId: { in: contacts } } });
    await prisma.contact.deleteMany({ where: { id: { in: contacts } } });
  });

  it("keeps the lead on a single delete, and says why", async () => {
    const m = await missed();
    expect(await deleteLead(m.lead.id)).toEqual({ success: false, error: MISSED_CALLER_KEPT });
    expect(await inTrash(m.lead.id)).toBe(false);
  });

  it("lets it go once we rang back, even if they did not answer", async () => {
    const m = await missed();
    await call(m.id, 30, "OUTBOUND", "NO_ANSWER");
    expect((await deleteLead(m.lead.id)).success).toBe(true);
    expect(await inTrash(m.lead.id)).toBe(true);
  });

  it("a bulk delete removes the rest and keeps only the missed callers", async () => {
    const m = await missed();
    const lost = await missed({ status: "LOST" });
    const p = await person();
    await call(p.id, 0, "INBOUND", "COMPLETED");
    const spoken = await leadFor(p.id);
    const res = await bulkDeleteLeads({ ids: [m.lead.id, lost.lead.id, spoken.id] });
    expect(res).toMatchObject({ success: true, data: { count: 1 } });
    expect(res.success && res.data.missedKept).toContain("2 leads were kept");
    expect(await Promise.all([m.lead.id, lost.lead.id, spoken.id].map(inTrash))).toEqual([false, false, true]);
    // The audit trail names only what was really deleted.
    expect(await prisma.activityLog.findMany({ where: { action: "BULK_DELETE", entityId: { in: [m.lead.id, lost.lead.id, spoken.id] } }, select: { entityId: true } })).toEqual([{ entityId: spoken.id }]);
  });

  it("holds with Sales accountability on, next to its own reason and deal rules", async () => {
    const key = "sales_accountability";
    const set = (enabled: boolean) => prisma.hrOpsFlag.upsert({ where: { key }, create: { key, enabled }, update: { enabled } });
    const why = { reason: "TEST" };
    await set(true);
    try {
      const m = await missed();
      const plain = await leadFor((await person()).id);
      const sold = await leadFor((await person()).id, { status: "WON" });
      const stage = await prisma.pipelineStage.findFirstOrThrow();
      await prisma.deal.create({ data: { title: `Guard ${U}`, leadId: sold.id, assignedToId: who.id, value: 1000, stageId: stage.id } });
      expect(await deleteLead(m.lead.id, why)).toEqual({ success: false, error: MISSED_CALLER_KEPT });
      expect(await bulkDeleteLeads({ ids: [m.lead.id, plain.id] })).toMatchObject({ success: false }); // still needs a reason
      const res = await bulkDeleteLeads({ ids: [m.lead.id, plain.id, sold.id], ...why });
      expect(res).toMatchObject({ success: true, data: { count: 1, kept: 1, missedKept: expect.stringContaining("1 lead was kept") } });
      expect(await Promise.all([m.lead.id, plain.id, sold.id].map(inTrash))).toEqual([false, true, false]);
      expect(await bulkDeleteLeads({ ids: [m.lead.id], ...why })).toMatchObject({ success: true, data: { count: 0 } });
      expect(await prisma.leadDeletion.count({ where: { leadId: m.lead.id } })).toBe(0);
    } finally {
      await set(false);
      await prisma.deal.deleteMany({ where: { title: `Guard ${U}` } });
    }
  });

  it("a call back BEFORE the newest missed call does not count", async () => {
    const m = await missed();
    await call(m.id, 10, "OUTBOUND", "COMPLETED");
    await call(m.id, 20, "INBOUND", "NO_ANSWER");
    expect([...(await missedCallersToKeep([m.lead.id]))]).toEqual([m.lead.id]);
  });

  it("does not hold leads the rule is not about", async () => {
    const marked = await missed({ callerType: "CUSTOMER" });
    const web = await missed({ source: "WEBSITE" });
    const worked = await missed({ status: "QUALIFIED" });
    const vendor = await missed();
    await prisma.nonCustomerNumber.create({ data: { phoneKey: vendor.phone.slice(-10), kind: "VENDOR", name: `Guard ${U}`, markedById: who.id } });
    const never = await leadFor((await person()).id); // no call at all
    const twin = await missed();
    await leadFor(twin.id, { source: "WEBSITE" }); // the caller is still in front of us
    const ids = [marked, web, worked, vendor, twin].map((x) => x.lead.id).concat(never.id);
    expect([...(await missedCallersToKeep(ids))]).toEqual([]);
  });

  it("two leads of one missed caller can't be deleted together", async () => {
    const m = await missed();
    const second = await leadFor(m.id);
    expect((await missedCallersToKeep([m.lead.id, second.id])).size).toBe(2);
    expect((await missedCallersToKeep([second.id])).size).toBe(0);
  });
});
