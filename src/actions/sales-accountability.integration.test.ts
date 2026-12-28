// Sales accountability, on and off, against a real database. Synthetic data
// only; needs a database whose name ends in _test.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: { id: "", role: "SALES_HEAD", name: "x" } }));
vi.mock("@/../auth", () => ({ auth: vi.fn(async () => session) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ authorization: "Bearer test" }) }));
vi.mock("@/lib/cron-auth", () => ({ isValidCronSecret: () => true }));

import { prisma } from "@/lib/prisma";
import { loadBoard } from "@/lib/sales-ops/board.server";
import { refreshLeaderItems } from "@/lib/sales-ops/leader-items.server";
import { bulkChangeLeadStatus, bulkDeleteLeads } from "./bulk.actions";
import { canChangeLeadSetup, saveSalesHead } from "./lead-setup.actions";
import { deleteLead, purgeLead, restoreLead, setWonUnpaidReason, updateLeadStatus, wonAsksForReason } from "./lead.actions";
import { actOnMissedFollowUp, deleteAsksForReason, fillMissingValues, reviewDeletedLeads } from "./sales-accountability.actions";
import { purgeOldTrash } from "./trash.actions";

const describe = vitestDescribe.skipIf(!new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.endsWith("_test"));
const U = Date.now();
const H = 3_600_000;
const DAY = 24 * H;
const T = 60_000;
const KEY = "sales_accountability";
const id = { boss: "", head: "", rep: "", finance: "" };
let n = 0;
let headBefore: string | null | undefined;
const made: string[] = [];

const as = (who: keyof typeof id) => {
  session.user = { id: id[who], role: { boss: "SUPER_ADMIN", head: "ADMIN", rep: "SALES_HEAD", finance: "FINANCE" }[who], name: who };
};
const setSwitch = (enabled: boolean) => prisma.hrOpsFlag.upsert({ where: { key: KEY }, create: { key: KEY, enabled }, update: { enabled } });
async function lead(data: Record<string, unknown> = {}) {
  n++;
  const c = await prisma.contact.create({ data: { firstName: "Sample", lastName: `Sa${U}-${n}`, phone: `+91${String(U + n).slice(-10)}` } });
  const l = await prisma.lead.create({ data: { title: `Sample ${n}`, contactId: c.id, createdById: id.rep, assignedToId: id.rep, leadQuality: "UNREVIEWED", ...data } as never });
  made.push(l.id);
  return l;
}
const get = (leadId: string) => prisma.lead.findUnique({ where: { id: leadId } });

describe("sales accountability", () => {
  beforeAll(async () => {
    for (const [k, role] of [["boss", "SUPER_ADMIN"], ["head", "ADMIN"], ["rep", "SALES_HEAD"], ["finance", "FINANCE"]] as const) {
      id[k] = (await prisma.user.create({ data: { name: `Sa ${k}`, email: `sa-${k}-${U}@example.test`, role } })).id;
    }
    headBefore = (await prisma.leadRules.findUnique({ where: { id: "default" } }))?.salesHeadId;
    await prisma.leadRules.upsert({ where: { id: "default" }, create: { id: "default", salesHeadId: id.head }, update: { salesHeadId: id.head } });
    await setSwitch(true);
  }, T);

  afterAll(async () => {
    await setSwitch(false);
    await prisma.leadRules.update({ where: { id: "default" }, data: { salesHeadId: headBefore ?? null } });
  }, T);

  it("switch off: deleting, targets and Won work as before", async () => {
    await setSwitch(false);
    as("rep");
    const a = await lead();
    expect(await deleteAsksForReason()).toBe(false);
    expect((await deleteLead(a.id)).success).toBe(true);
    expect(await prisma.leadDeletion.count({ where: { leadId: a.id } })).toBe(0);
    expect(await canChangeLeadSetup()).toBe(true);
    expect(await wonAsksForReason((await lead()).id)).toBe(false);
    expect(await refreshLeaderItems()).toHaveProperty("skipped");
    expect((await reviewDeletedLeads([a.id], "AGREED")).success).toBe(false);
    await setSwitch(true);
  }, T);

  it("only the Head of Sales and management change targets; only management changes the Head of Sales", async () => {
    as("rep");
    expect(await canChangeLeadSetup()).toBe(false);
    as("finance");
    expect(await canChangeLeadSetup()).toBe(false);
    as("head");
    expect(await canChangeLeadSetup()).toBe(true);
    expect((await saveSalesHead(id.rep)).success).toBe(false);
    as("boss");
    expect(await canChangeLeadSetup()).toBe(true);
  }, T);

  it("deleting needs a reason, and nobody agrees to their own", async () => {
    as("rep");
    const a = await lead();
    expect(await deleteLead(a.id)).toMatchObject({ success: false });
    expect((await get(a.id))?.deletedAt).toBeNull();
    expect((await deleteLead(a.id, { reason: "WRONG_NUMBER" })).success).toBe(true);
    expect((await reviewDeletedLeads([a.id], "AGREED")).success).toBe(false); // not a leader
    as("head");
    expect(await reviewDeletedLeads([a.id], "RESTORED")).toEqual({ success: true, data: { done: 1, own: 0 } });
    expect((await get(a.id))?.deletedAt).toBeNull();
    expect((await deleteLead(a.id, { reason: "TEST" })).success).toBe(true);
    expect(await reviewDeletedLeads([a.id], "AGREED")).toEqual({ success: true, data: { done: 0, own: 1 } });
    as("boss");
    expect(await reviewDeletedLeads([a.id], "AGREED")).toEqual({ success: true, data: { done: 1, own: 0 } });
    expect(await prisma.leadDeletion.findMany({ where: { leadId: a.id }, orderBy: { createdAt: "asc" }, select: { decision: true } })).toEqual([{ decision: "RESTORED" }, { decision: "AGREED" }]);
  }, T);

  it("bulk delete keeps leads with a deal", async () => {
    as("rep");
    const [a, b] = [await lead(), await lead()];
    const stage = await prisma.pipelineStage.create({ data: { name: `Sa ${U}`, order: 1000 + (U % 1_000_000) } });
    await prisma.deal.create({ data: { title: "Sample", leadId: b.id, stageId: stage.id, orderInStage: 0, value: 100_000, assignedToId: id.rep } as never });
    expect(await bulkDeleteLeads({ ids: [a.id, b.id] })).toMatchObject({ success: false });
    expect(await bulkDeleteLeads({ ids: [a.id, b.id], reason: "DUPLICATE" })).toEqual({ success: true, data: { count: 1, kept: 1 } });
    expect((await get(b.id))?.deletedAt).toBeNull();
  }, T);

  it("nothing is erased until 30 days after somebody agreed", async () => {
    const old = new Date(Date.now() - 45 * DAY);
    const [never, fresh, agreed] = [await lead({ deletedAt: old }), await lead({ deletedAt: old }), await lead({ deletedAt: old })];
    const row = (leadId: string, days: number) => prisma.leadDeletion.create({ data: { leadId, deletedAt: old, decision: "AGREED", decidedById: id.head, decidedAt: new Date(Date.now() - days * DAY) } });
    await row(fresh.id, 5);
    await row(agreed.id, 31);
    as("boss");
    expect((await purgeLead(never.id)).success).toBe(false);
    await purgeOldTrash();
    expect(await get(never.id)).not.toBeNull();
    expect(await get(fresh.id)).not.toBeNull();
    expect(await get(agreed.id)).toBeNull();
    expect((await restoreLead(never.id)).success).toBe(true);
  }, T);

  it("a missed follow-up is raised once, acted on with a note, and cleared by a real contact", async () => {
    const [missed, noted, moved, early] = [
      await lead({ followUpDate: new Date(Date.now() - 30 * H) }),
      await lead({ followUpDate: new Date(Date.now() - 30 * H) }),
      await lead({ followUpDate: new Date(Date.now() - 31 * H) }),
      await lead({ followUpDate: new Date(Date.now() - H) }),
    ];
    await prisma.crmNote.create({ data: { leadId: noted.id, body: "Called", authorId: id.rep } as never });
    await refreshLeaderItems();
    await refreshLeaderItems();
    const items = await prisma.salesLeaderItem.findMany({ where: { leadId: { in: [missed.id, noted.id, moved.id, early.id] } } });
    expect(items.map((i) => i.leadId).sort()).toEqual([missed.id, moved.id].sort());
    const item = items.find((i) => i.leadId === missed.id)!;

    as("rep");
    expect((await actOnMissedFollowUp(item.id, { kind: "SPOKE", note: "Told them" })).success).toBe(false);
    as("head");
    expect((await actOnMissedFollowUp(item.id, { kind: "SPOKE", note: "" })).success).toBe(false);
    expect((await loadBoard()).waiting.map((r) => r.leadId)).toContain(missed.id);
    expect((await actOnMissedFollowUp(item.id, { kind: "SPOKE", note: "Will call by 4 PM" })).success).toBe(true);
    const board = await loadBoard();
    expect(board.waiting.map((r) => r.leadId)).not.toContain(missed.id);
    expect(board.acted.map((r) => r.leadId)).toContain(missed.id);

    await prisma.lead.update({ where: { id: moved.id }, data: { followUpDate: new Date(Date.now() + DAY) } });
    await prisma.crmNote.create({ data: { leadId: missed.id, body: "Reached", authorId: id.rep } as never });
    const before = (await loadBoard()).days[0].count;
    await refreshLeaderItems();
    const how = await prisma.salesLeaderItem.findMany({ where: { leadId: { in: [missed.id, moved.id] } }, select: { leadId: true, clearedHow: true } });
    expect(new Map(how.map((h) => [h.leadId, h.clearedHow]))).toEqual(new Map([[missed.id, "CONTACTED"], [moved.id, "MOVED"]]));
    const after = (await loadBoard()).days[0].count;
    expect(after.acted).toBe(before.acted); // a moved date is not work done
    expect(after.contacted).toBe(before.contacted);
  }, T);

  it("Won needs a payment or a reason; bulk Won is refused without one", async () => {
    as("rep");
    const a = await lead({ status: "NEGOTIATION", eventType: "WEDDING", eventDate: new Date(Date.now() + 40 * DAY), guestCount: 100, bookingValue: 100_000 });
    expect(await wonAsksForReason(a.id)).toBe(true);
    const bare = await updateLeadStatus(a.id, "WON" as never, { bookingValue: 100_000 });
    expect(bare).toMatchObject({ success: false, needsUnpaidReason: true });
    const bulk = await bulkChangeLeadStatus({ ids: [a.id], status: "WON" });
    expect((await get(a.id))?.status).toBe("NEGOTIATION");
    expect(JSON.stringify(bulk)).toContain("one at a time");
    const won = await updateLeadStatus(a.id, "WON" as never, { bookingValue: 100_000, unpaid: { reason: "OTHER", note: "Cheque collected, not banked" } });
    expect(won).toMatchObject({ success: true });
    expect(await prisma.leadWonUnpaid.findUnique({ where: { leadId: a.id } })).toMatchObject({ reason: "OTHER", byId: id.rep });
    expect((await loadBoard()).unpaid.map((r) => r.leadId)).not.toContain(a.id);
    // A week later it is asked for again.
    expect((await loadBoard(new Date(Date.now() + 8 * DAY))).unpaid.map((r) => r.leadId)).toContain(a.id);
    expect((await setWonUnpaidReason(a.id, { reason: "PAYING_ON_DATE" })).success).toBe(false);
  }, T);

  it("a quoted lead needs a value, taken from its quotation when there is one", async () => {
    as("rep");
    const [bare, quoted] = [await lead({ status: "QUALIFIED" }), await lead({ status: "QUALIFIED" })];
    await prisma.salesQuotation.create({ data: { quoteNumber: `SA-${U}`, status: "APPROVED", leadId: quoted.id, grandTotal: 250_000, inputsJson: {}, createdById: id.rep } as never });
    expect(await updateLeadStatus(bare.id, "PROPOSAL_SENT" as never)).toMatchObject({ success: false });
    expect((await get(bare.id))?.status).toBe("QUALIFIED");
    const r = await updateLeadStatus(quoted.id, "PROPOSAL_SENT" as never);
    expect(r).toMatchObject({ success: true });
    expect(Number((await get(quoted.id))?.estimatedValue)).toBe(250_000);

    await prisma.lead.update({ where: { id: quoted.id }, data: { estimatedValue: null } });
    expect((await fillMissingValues()).success).toBe(false); // a salesperson
    as("head");
    expect((await fillMissingValues()).success).toBe(true);
    expect(Number((await get(quoted.id))?.estimatedValue)).toBe(250_000);
  }, T);
});
