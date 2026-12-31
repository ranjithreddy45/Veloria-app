// Finance's tasks for a day against a real Postgres: every kind of work lands
// on the list once, with its holder, importance and dependency, and a past day
// stays as it was. Synthetic data only, *_test databases only. Nothing is sent.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { istDayKey, istTime, shiftDayKey, weekdayOf } from "@/lib/hr-ops/calendar";
import { SINCE_KEY } from "./receivables";
import { loadDayTasks, type DayView } from "./day-tasks";
import { loadHistory } from "./accountability";

const IS_TEST_DB = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.endsWith("_test");
  } catch {
    return false;
  }
})();
const describe = vitestDescribe.skipIf(!IS_TEST_DB);
const U = Date.now();
const T = 120_000;
// The Wednesday after next, so nothing depends on the day the test runs.
let WED = shiftDayKey(istDayKey(new Date()), 7);
while (weekdayOf(WED) !== 3) WED = shiftDayKey(WED, 1);
const MON = shiftDayKey(WED, -2), TUE = shiftDayKey(WED, -1);
const now = istTime(WED, "16:00");
const ids = { md: "", fin: "", ops: "", sales: "", emp: "", vendor: "", entity: "" };
const name = (t: string) => `Synthetic ${t} ${U}`;
const find = (v: DayView, key: string) => v.rows.find((r) => r.key === key);

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  const mk = (tag: string, role: "SUPER_ADMIN" | "FINANCE" | "EVENT_COORDINATOR" | "SALES_EXEC") => prisma.user.create({ data: { email: `finday-${tag}-${U}@test.local`, name: name(tag), role } });
  const [md, fin, ops, sales] = await Promise.all([mk("md", "SUPER_ADMIN"), mk("fin", "FINANCE"), mk("ops", "EVENT_COORDINATOR"), mk("sales", "SALES_EXEC")]);
  Object.assign(ids, { md: md.id, fin: fin.id, ops: ops.id, sales: sales.id });
  await prisma.hrOpsRoleGrant.createMany({ data: [{ userId: md.id, role: "CEO" }, { userId: fin.id, role: "FINANCE" }, { userId: ops.id, role: "EVENT_OPERATIONS" }] });
  ids.entity = (await prisma.legalEntity.create({ data: { name: name("Entity"), shortCode: `D${String(U).slice(-5)}` } })).id;
  ids.emp = (await prisma.employee.create({ data: { empCode: `DT-${U}`, firstName: "Synthetic", lastName: "Fin", legalEntityId: ids.entity, userId: fin.id } })).id;
  ids.vendor = (await prisma.vendor.create({ data: { name: name("Vendor"), category: "CATERING", phone: `9${String(U).slice(-9)}` } })).id;
  await prisma.hrOpsSetting.upsert({ where: { key: SINCE_KEY }, create: { key: SINCE_KEY, value: MON }, update: { value: MON } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await prisma.hrOpsRoleGrant.updateMany({ where: { userId: { in: [ids.md, ids.fin, ids.ops] }, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.user.updateMany({ where: { id: { in: [ids.md, ids.fin, ids.ops, ids.sales] } }, data: { isActive: false } });
  await prisma.$disconnect();
});

describe("Finance's tasks for a day", () => {
  it(
    "lists the daily routine on working days, and keeps a missed close as not done",
    async () => {
      const sent = { closedById: ids.fin, closedAt: istTime(TUE, "18:10") };
      await prisma.finDailyClose.upsert({ where: { dayKey: TUE }, create: { dayKey: TUE, ...sent }, update: sent });
      const wed = await loadDayTasks(undefined, now);
      expect(find(wed, `close:${WED}`)).toMatchObject({ state: "TODO", late: false, who: expect.any(String) });
      const tue = await loadDayTasks(TUE, now);
      expect(find(tue, `close:${TUE}`)).toMatchObject({ state: "DONE", late: false });
      const mon = await loadDayTasks(MON, now);
      expect(find(mon, `close:${MON}`)).toMatchObject({ state: "TODO", late: true });
      expect(wed.strip.map((s) => s.day)).toEqual([MON, TUE, WED]);
      // The strip says the same as the day itself.
      expect(wed.strip[1].count).toEqual(tue.count);
      expect(wed.count.done + wed.count.todo + wed.count.waiting).toBe(wed.rows.length);
    },
    T,
  );

  it(
    "follows a vendor bill from approval to Event Operations, and a run to the MD",
    async () => {
      const bill = (n: string, over: object) => prisma.vendorBill.create({ data: { billNumber: `VB-DT-${U}-${n}`, vendorId: ids.vendor, amount: 20000, createdById: ids.sales, eventDate: istTime(MON, "18:00"), createdAt: istTime(MON, "11:00"), ...over } });
      const draft = await bill("1", {});
      const own = await bill("2", { createdById: ids.fin });
      const approved = await bill("3", { status: "APPROVED", approvedAt: istTime(TUE, "12:00"), approvedById: ids.fin });
      const run = await prisma.finPaymentRun.create({ data: { runDate: new Date(`${MON}T00:00:00Z`), status: "SUBMITTED", preparedById: ids.fin, createdAt: istTime(MON, "11:00"), submittedAt: istTime(MON, "17:00") } });
      await prisma.payout.create({ data: { amount: 5000, type: "VENDOR_PAYMENT", vendorId: ids.vendor, runId: run.id } });
      const v = await loadDayTasks(undefined, now);
      const solo = v.people.some((p) => p.key === ids.fin); // one Finance person in this database
      expect(find(v, `bill:${draft.id}`)).toMatchObject({ state: "TODO", importance: "IMPORTANT", holdsUp: "Paying the vendor" });
      if (solo) expect(find(v, `bill:${own.id}`)!.state).toBe("WAITING"); // nobody approves their own bill
      expect(find(v, `bill:${approved.id}`)).toBeUndefined(); // done the day before
      expect(find(await loadDayTasks(TUE, now), `bill:${approved.id}`)).toMatchObject({ state: "DONE", who: name("fin") });
      expect(find(v, `work:${approved.id}`)).toMatchObject({ state: "WAITING", needs: "Event Operations to confirm" });
      expect(find(v, `run-md:${run.id}`)).toMatchObject({ state: "WAITING", late: true, amount: 5000 });
      expect(find(await loadDayTasks(MON, now), `run:${run.id}`)).toMatchObject({ state: "DONE", late: false });
    },
    T,
  );

  it(
    "ranks tax above the rest, shows what a blocked task waits for, and pays claims once",
    async () => {
      const tax = await prisma.finDuePayment.create({ data: { kind: "TAX", label: "GST", amount: 12000, dueDate: new Date(`${TUE}T00:00:00Z`), createdById: ids.fin, createdAt: istTime(MON, "10:00") } });
      const far = await prisma.finDuePayment.create({ data: { kind: "RENT", label: "Rent", amount: 9000, dueDate: new Date(`${shiftDayKey(WED, 9)}T00:00:00Z`), createdById: ids.fin, createdAt: istTime(MON, "10:00") } });
      const cat = await prisma.hrTaskCategory.create({ data: { key: `dt-${U}`, name: name("Category") } });
      const task = await prisma.hrTask.create({
        data: { code: `HR-DT-${U}`, title: "Send the audit file", categoryId: cat.id, legalEntityId: ids.entity, assignedById: ids.md, assigneeEmployeeId: ids.emp, priority: "HIGH", status: "BLOCKED", dependsOnText: "The auditor's list", originalDueAt: istTime(shiftDayKey(WED, 1), "18:00"), currentDueAt: istTime(shiftDayKey(WED, 1), "18:00") },
      });
      const claim = await prisma.hrReimbursementClaim.create({ data: { employeeId: ids.emp, category: "TRAVEL", title: "Private title", amount: 700, claimDate: new Date(`${MON}T00:00:00Z`), status: "APPROVED", createdAt: istTime(MON, "10:00") } });
      let v = await loadDayTasks(undefined, now);
      expect(find(v, `due:${tax.id}`)).toMatchObject({ importance: "URGENT", late: true, state: "TODO" });
      expect(v.rows[0].importance).toBe("URGENT");
      expect(find(v, `due:${far.id}`)).toBeUndefined();
      expect(find(v, `hr:${task.id}`)).toMatchObject({ state: "WAITING", needs: "The auditor's list", importance: "IMPORTANT" });
      expect(find(v, `claim:${claim.id}`)).toMatchObject({ state: "TODO", title: "Pay a staff claim", detail: null }); // the claim's own words stay private

      await prisma.hrReimbursementClaim.update({ where: { id: claim.id }, data: { status: "PAID", paidAt: now } });
      const ev = await prisma.hrClaimEvent.create({ data: { claimId: claim.id, action: "PAID", actorId: ids.fin, createdAt: istTime(WED, "15:00") } });
      v = await loadDayTasks(undefined, now);
      expect(find(v, `claim:${claim.id}`)).toBeUndefined();
      expect(find(v, `claim-ev:${ev.id}`)).toMatchObject({ state: "DONE", who: name("fin") });
    },
    T,
  );

  it(
    "shows amounts changed by hand, in the day and in the history",
    async () => {
      const contact = await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Host ${U}` } });
      const inv = await prisma.invoice.create({ data: { invoiceNumber: `INV-DT-${U}`, status: "SENT", dueDate: now, subtotal: 90000, totalAmount: 90000, balanceDue: 50000, contactId: contact.id, createdById: ids.fin, cancelPending: true, cancelReason: "Raised twice", cancelRequestedAt: istTime(TUE, "12:00") } });
      await prisma.activityLog.create({ data: { userId: ids.fin, action: "invoice_amounts_adjusted", entityType: "Invoice", entityId: inv.id, createdAt: istTime(WED, "12:00"), changes: { reason: "Client paid", paidBefore: 90000, paidAfter: 40000, totalBefore: 90000, totalAfter: 90000 } } });
      const v = await loadDayTasks(undefined, now);
      expect(v.also).toContainEqual({ what: "Changed an invoice by hand", n: 1 });
      expect(find(v, `icancel:${inv.id}`)).toMatchObject({ state: "TODO", detail: `INV-DT-${U}: Raised twice` });
      const h = await loadHistory({ month: WED.slice(0, 7), text: `INV-DT-${U}` });
      expect(h.rows[0]).toMatchObject({ by: name("fin"), what: "Changed an invoice by hand: paid amount from ₹90,000 to ₹40,000", note: "Client paid" });
    },
    T,
  );
});
