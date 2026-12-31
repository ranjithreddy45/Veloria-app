// finance-ops step 3 against a real Postgres: chasing, customer reminders,
// bank matching and the Daily close. Spec docs/finance-ops/SPEC.md §8 tests 5–8.
// Time is passed in (simulated `now`), no fake timers. Synthetic data only,
// *_test databases only. Nothing is sent: the outbox sandboxes email outside
// production and customer reminders are only logged.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => {} }));
// Belt and braces: no customer notification from recordPayment in tests.
vi.mock("@/lib/payments/apply-capture", async (orig) => ({ ...(await orig<object>()), notifyCustomerOfPayment: async () => {} }));
// WhatsApp never leaves the test: every send is recorded here instead.
const whatsappSends = vi.hoisted(() => [] as { to: string; template?: string; params?: Record<string, string>; language?: string }[]);
vi.mock("@/lib/integrations/whatsapp", async (orig) => ({
  ...(await orig<object>()),
  sendWhatsApp: async (p: { to: string; template?: string; params?: Record<string, string>; language?: string }) => {
    whatsappSends.push(p);
    return { success: true, messageId: `wamid.test.${whatsappSends.length}` };
  },
}));

import { prisma } from "@/lib/prisma";
import { installFinanceOpsGuards, isFinGuardError } from "@/lib/finance-ops/db-guards";
import { runFinanceOpsTick } from "@/lib/finance-ops/server/chase-runner";
import { drainDeliveries } from "@/lib/hr-ops/server/engine-runner";
import { autoMatchReceipts, closeView, loadReceipts } from "@/lib/finance-ops/server/close";
import { latestBankBalance } from "@/lib/finance-ops/server/payments";
import { cashSoFarForEvent } from "@/lib/finance-ops/server/cash";
import { todayView } from "@/lib/finance-ops/server/today";
import { istDayKey, shiftDayKey, weekdayOf } from "@/lib/hr-ops/calendar";
import { SINCE_KEY } from "@/lib/finance-ops/server/receivables";
import { askAboutItem, closeDay, explainReceipt, giveDate, importStatement, recordCall } from "./finance-ops-daily.actions";
import { recordPayment } from "./payment.actions";
import { createVendorBill, setVendorBillDueDate } from "./vendor-bill.actions";
import { REMINDER_TEMPLATE_KEY, remindersLiveTemplate, sendQueuedReminders } from "@/lib/finance-ops/server/reminders";

const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
const IS_TEST_DB = dbName.endsWith("_test");
const describe = vitestDescribe.skipIf(!IS_TEST_DB);
const U = Date.now();
const T = 120_000;
const ist = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`);
const today = istDayKey(new Date());

const ids = { md: "", fin: "", sales: "", contact: "", phoneContact: "", venue: "", bank: "", gl: "", vendor: "" };
const as = (id: string, role = "STAFF") => {
  session.user = { id, role, name: `user-${id.slice(-4)}` };
};

/** The first day on or after `from` with this weekday (0 = Sunday). */
function nextWeekday(from: string, dow: number): string {
  let d = from;
  while (weekdayOf(d) !== dow) d = shiftDayKey(d, 1);
  return d;
}

let seq = 0;
async function eventInvoice(eventDay: string, total = 100000, contactId = ids.contact) {
  seq += 1;
  const bk = await prisma.booking.create({
    data: { bookingNumber: `BK-F3-${U}-${seq}`, eventName: "Synthetic party", eventType: "WEDDING", date: new Date(`${eventDay}T00:00:00Z`), timeSlot: "EVENING", guestCount: 100, totalAmount: total, venueId: ids.venue, contactId, createdById: ids.fin },
  });
  return prisma.invoice.create({
    data: {
      invoiceNumber: `INV-F3-${U}-${seq}`, status: "SENT", dueDate: new Date(`${eventDay}T00:00:00Z`), subtotal: total, totalAmount: total, balanceDue: total, contactId, createdById: ids.sales, bookingId: bk.id,
      installments: {
        create: [
          { label: "Booking advance", amount: total * 0.3, dueDate: new Date(`${shiftDayKey(eventDay, -40)}T06:30:00Z`), order: 0 },
          { label: "Part payment", amount: total * 0.5, dueDate: new Date(`${shiftDayKey(eventDay, -15)}T06:30:00Z`), order: 1 },
          { label: "Final balance", amount: total * 0.2, dueDate: new Date(`${shiftDayKey(eventDay, -2)}T06:30:00Z`), order: 2 },
        ],
      },
    },
  });
}

async function tick(now: Date) {
  const r = await runFinanceOpsTick(now);
  await drainDeliveries(now);
  return r;
}

const mdMessages = (ruleKey: string, entityId?: string) =>
  prisma.hrOpsDelivery.findMany({ where: { userId: ids.md, dedupeKey: { contains: `|${ruleKey}|` }, ...(entityId ? { entityId } : {}) } });

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installFinanceOpsGuards(prisma);
  const mk = (tag: string, role: "SUPER_ADMIN" | "FINANCE" | "SALES_EXEC") => prisma.user.create({ data: { email: `finops3-${tag}-${U}@test.local`, name: `Fin-ops3 ${tag}`, role } });
  const [md, fin, sales] = await Promise.all([mk("md", "SUPER_ADMIN"), mk("fin", "FINANCE"), mk("sales", "SALES_EXEC")]);
  Object.assign(ids, { md: md.id, fin: fin.id, sales: sales.id });
  await prisma.hrOpsRoleGrant.createMany({ data: [{ userId: md.id, role: "CEO" }, { userId: fin.id, role: "FINANCE" }] });
  ids.contact = (await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Host ${U}` } })).id;
  ids.phoneContact = (await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Phone ${U}`, phone: `+9198${String(U).slice(-8)}` } })).id;
  ids.vendor = (await prisma.vendor.create({ data: { name: `Synthetic Florist ${U}`, category: "DECORATION", phone: `92222${String(U).slice(-5)}` } })).id;
  ids.venue = (await prisma.venue.create({ data: { name: `Synthetic Hall F3 ${U}`, capacity: 300, pricePerSlot: 100000 } })).id;
  ids.gl = (await prisma.finAccount.create({ data: { code: `T3-${U}`, name: "Synthetic bank GL", type: "ASSET" } })).id;
  ids.bank = (await prisma.finBankAccount.create({ data: { name: `Synthetic bank ${U}`, glAccountId: ids.gl } })).id;
  // Chasing of receipts, bank lines and closes starts today; today's close is not yet sent.
  await prisma.hrOpsSetting.upsert({ where: { key: SINCE_KEY }, create: { key: SINCE_KEY, value: today }, update: { value: today } });
  await prisma.finDailyClose.deleteMany({ where: { dayKey: today } });
  await prisma.hrOpsFlag.upsert({ where: { key: "finance_ops" }, create: { key: "finance_ops", enabled: true }, update: { enabled: true } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: false } });
  // Leave no extra CEO or Finance behind: other suites count who holds those roles.
  await prisma.hrOpsRoleGrant.updateMany({ where: { userId: { in: [ids.md, ids.fin] }, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.$disconnect();
});

describe("finance-ops: test 5, an unpaid balance is chased at 15, 7 and 3 days, reaches the MD 2 days before, and stops once paid", () => {
  it(
    "follows one event from 16 days out to paid",
    async () => {
      const E = nextWeekday(shiftDayKey(today, 45), 6); // a Saturday; 2 days before is a Thursday
      const inv = await eventInvoice(E);
      const reminders = () => prisma.finCustomerReminder.findMany({ where: { invoiceId: inv.id }, orderBy: { stage: "desc" } });
      const items = () => prisma.finChaseItem.findMany({ where: { entityId: inv.id }, orderBy: { firstSeenAt: "asc" } });

      await tick(ist(shiftDayKey(E, -16), "10:30"));
      expect(await reminders()).toHaveLength(0);
      expect(await items()).toHaveLength(0);

      // 15 days before: the customer is reminded with the amount and the link; Finance must call.
      await tick(ist(shiftDayKey(E, -15), "10:30"));
      const r = await reminders();
      expect(r.map((x) => x.stage)).toEqual([15]);
      expect(Number(r[0].amount)).toBe(80000);
      expect(r[0].link).toMatch(new RegExp(`/pay/${inv.id}$`));
      expect(r[0].status).toBe("LOGGED");
      let it1 = await items();
      expect(it1.map((x) => [x.rule, x.status])).toEqual([["LOW_PAID_15", "OPEN"]]);
      // A second run the same day changes nothing.
      await tick(ist(shiftDayKey(E, -15), "11:30"));
      expect(await reminders()).toHaveLength(1);
      expect(await items()).toHaveLength(1);

      // Finance acts: a call, then gives a date (a date can be moved once).
      as(ids.fin, "FINANCE");
      expect(await recordCall({ itemId: it1[0].id, note: "Customer will pay this week" })).toEqual({ success: true, data: { calls: 1 } });
      const d1 = shiftDayKey(today, 1);
      expect((await giveDate({ itemId: it1[0].id, day: d1, note: "Promised by then" })).success).toBe(true);
      expect((await giveDate({ itemId: it1[0].id, day: shiftDayKey(d1, 1), note: "Moved once" })).success).toBe(true);
      expect(await giveDate({ itemId: it1[0].id, day: shiftDayKey(d1, 2), note: "Again" })).toMatchObject({ success: false, error: expect.stringMatching(/moved once/) });

      await tick(ist(shiftDayKey(E, -7), "10:30"));
      expect((await reminders()).map((x) => x.stage)).toEqual([15, 7]);

      // 3 days before: the third reminder; the balance item replaces the part-payment item.
      await tick(ist(shiftDayKey(E, -3), "10:30"));
      expect((await reminders()).map((x) => x.stage)).toEqual([15, 7, 3]);
      it1 = await items();
      expect(it1.map((x) => [x.rule, x.status, x.resolvedHow])).toEqual([
        ["LOW_PAID_15", "RESOLVED", "Moved on"],
        ["BALANCE_3", "OPEN", null],
      ]);
      const bal = it1[1];
      expect(await mdMessages("md-balance_3", bal.id)).toHaveLength(0);

      // Finance asks the salesperson: a task with a deadline, and the item shows who it waits for.
      as(ids.fin, "FINANCE");
      const asked = await askAboutItem({ itemId: bal.id, userId: ids.sales, note: "Please help collect the balance" });
      expect(asked.success).toBe(true);
      expect((await prisma.finChaseItem.findUniqueOrThrow({ where: { id: bal.id } })).waitingForUserId).toBe(ids.sales);
      expect(await prisma.hrOpsDelivery.count({ where: { userId: ids.sales, dedupeKey: { contains: "|finance-ask|" } } })).toBeGreaterThan(0);

      // 2 days before: the MD is told at once (pay by a date, or allow).
      await tick(ist(shiftDayKey(E, -2), "10:30"));
      const md = await mdMessages("md-balance_3", bal.id);
      expect(md.map((m) => m.channel).sort()).toEqual(["EMAIL", "IN_APP"]);
      expect(md.find((m) => m.channel === "IN_APP")?.status).toBe("SENT");
      expect(md.find((m) => m.channel === "EMAIL")?.status).toBe("SANDBOXED"); // never sent outside production
      expect(md[0].title).not.toMatch(/Synthetic/); // a title and a link, no customer name

      // Paid in full: everything stops.
      await prisma.invoice.update({ where: { id: inv.id }, data: { balanceDue: 0, paidAmount: 100000, status: "PAID" } });
      await tick(ist(shiftDayKey(E, -1), "10:30"));
      const after = await prisma.finChaseItem.findUniqueOrThrow({ where: { id: bal.id } });
      expect(after).toMatchObject({ status: "RESOLVED", resolvedHow: "Paid" });
      expect(await reminders()).toHaveLength(3);
      expect(await mdMessages("md-balance_3", bal.id)).toHaveLength(2);
      expect(await prisma.finChaseItem.count({ where: { entityId: inv.id, status: "OPEN" } })).toBe(0);
    },
    T,
  );

  it(
    "a message queued for an item that is resolved before it goes out is skipped, not sent",
    async () => {
      const E = nextWeekday(shiftDayKey(today, 70), 6);
      const inv = await eventInvoice(E);
      const at3 = ist(shiftDayKey(E, -2), "10:30");
      await runFinanceOpsTick(at3); // queued, not drained
      const item = await prisma.finChaseItem.findFirstOrThrow({ where: { entityId: inv.id, rule: "BALANCE_3" } });
      await prisma.invoice.update({ where: { id: inv.id }, data: { balanceDue: 0, paidAmount: 100000, status: "PAID" } });
      await runFinanceOpsTick(new Date(at3.getTime() + 60_000));
      await drainDeliveries(new Date(at3.getTime() + 120_000));
      const md = await mdMessages("md-balance_3", item.id);
      expect(md.length).toBe(2);
      expect(md.every((m) => m.status === "SKIPPED")).toBe(true);
    },
    T,
  );
});

describe("finance-ops: test 6, a receipt cannot be edited, deleted or back-dated; a correction keeps the original", () => {
  it(
    "refuses through the app and the database; a correction is a new receipt beside the cancelled original",
    async () => {
      const inv = await eventInvoice(shiftDayKey(today, 90), 300000);
      as(ids.fin, "FINANCE");
      const back = await recordPayment({ invoiceId: inv.id, amount: 1000, method: "UPI", paidOn: shiftDayKey(today, -3) });
      expect(back.success).toBe(false);

      const p = await prisma.payment.create({ data: { invoiceId: inv.id, amount: 5000, method: "UPI", status: "COMPLETED", paidAt: new Date(), receiptNumber: `RCPT-F3-${U}` } });
      const refused = async (q: Promise<unknown>) => expect(isFinGuardError(await q.then(() => null, (e: unknown) => e))).toBe(true);
      await refused(prisma.payment.update({ where: { id: p.id }, data: { amount: 4000 } }));
      await refused(prisma.payment.delete({ where: { id: p.id } }));
      await refused(prisma.payment.create({ data: { invoiceId: inv.id, amount: 100, method: "UPI", status: "COMPLETED", paidAt: new Date(Date.now() - 5 * 86_400_000) } }));
      await prisma.payment.update({ where: { id: p.id }, data: { status: "CANCELLED", cancelReason: "Wrong amount; corrected receipt follows" } });
      const fixed = await prisma.payment.create({ data: { invoiceId: inv.id, amount: 4000, method: "UPI", status: "COMPLETED", paidAt: new Date(), receiptNumber: `RCPT-F3-${U}-2` } });
      const both = await prisma.payment.findMany({ where: { id: { in: [p.id, fixed.id] } } });
      expect(both).toHaveLength(2);
      const orig = both.find((x) => x.id === p.id)!;
      expect(Number(orig.amount)).toBe(5000);
      expect(orig.status).toBe("CANCELLED");
    },
    T,
  );

  it(
    "cash for one event cannot go above ₹1,99,999 (spec §7)",
    async () => {
      const inv = await eventInvoice(shiftDayKey(today, 95), 400000);
      as(ids.fin, "FINANCE");
      expect((await recordPayment({ invoiceId: inv.id, amount: 150000, method: "CASH" })).success).toBe(true);
      const over = await recordPayment({ invoiceId: inv.id, amount: 60000, method: "CASH" });
      expect(over).toMatchObject({ success: false, error: expect.stringMatching(/at most ₹49,999 more/) });
      expect((await recordPayment({ invoiceId: inv.id, amount: 60000, method: "UPI" })).success).toBe(true);
    },
    T,
  );
});

describe("finance-ops: test 7, importing the same bank statement twice creates no duplicates", () => {
  it(
    "imports once, matches by reference once, and a second import adds nothing",
    async () => {
      const inv = await eventInvoice(shiftDayKey(today, 100));
      const utr = `UTR${String(U).slice(-10)}`;
      const receipt = await prisma.payment.create({ data: { invoiceId: inv.id, amount: 25000, method: "UPI", status: "COMPLETED", paidAt: new Date(), transactionId: utr } });
      const [y, m, d] = today.split("-");
      const csv = [
        "Date,Description,Reference,Debit,Credit,Balance",
        `${d}/${m}/${y},NEFT CREDIT SYNTHETIC,${utr},,25000.00,125000.00`,
        `${d}/${m}/${y},UPI CREDIT SYNTHETIC ${U},,,9999.00,134999.00`,
      ].join("\n");
      as(ids.fin, "FINANCE");
      const first = await importStatement({ bankAccountId: ids.bank, csv });
      expect(first).toMatchObject({ success: true, data: { imported: 2, duplicates: 0 } });
      expect(first.success && first.data.matched).toBeGreaterThanOrEqual(1);
      const paymentsBefore = await prisma.payment.count({ where: { invoiceId: inv.id } });

      const second = await importStatement({ bankAccountId: ids.bank, csv });
      expect(second).toMatchObject({ success: true, data: { imported: 0, duplicates: 2 } });
      expect(await prisma.finBankTxn.count({ where: { bankAccountId: ids.bank } })).toBe(2);
      const matches = await prisma.finReceiptMatch.findMany({ where: { paymentId: receipt.id } });
      expect(matches).toHaveLength(1);
      expect(matches[0].how).toBe("REFERENCE");
      const line = await prisma.finBankTxn.findUniqueOrThrow({ where: { id: matches[0].bankTxnId! } });
      expect(line.status).toBe("MATCHED");
      // Never a second record of the same payment.
      expect(await prisma.payment.count({ where: { invoiceId: inv.id } })).toBe(paymentsBefore);
      // The statement's Balance column is kept, for screen 3's bank balance.
      const lines = await prisma.finBankTxn.findMany({ where: { bankAccountId: ids.bank }, select: { runningBalance: true } });
      expect(lines.map((x) => Number(x.runningBalance)).sort()).toEqual([125000, 134999]);
      expect(await latestBankBalance()).not.toBeNull();
      // The database refuses a duplicate line however it is sent.
      const again = await prisma.finBankTxn.create({ data: { bankAccountId: ids.bank, date: line.date, description: line.description, credit: line.credit, dedupeHash: line.dedupeHash } }).then(() => null, (e: unknown) => e);
      expect((again as { code?: string } | null)?.code).toBe("P2002");
    },
    T,
  );

  it(
    "the first statement after switching on matches receipts made before chasing started",
    async () => {
      // A receipt made today, and chasing that starts 3 days later: the first
      // statement imported then covers today, so its line must find the receipt.
      const inv = await eventInvoice(shiftDayKey(today, 105));
      const receipt = await prisma.payment.create({ data: { invoiceId: inv.id, amount: 31313, method: "UPI", status: "COMPLETED", paidAt: new Date() } });
      const later = shiftDayKey(today, 3);
      const before = await prisma.hrOpsSetting.findUnique({ where: { key: SINCE_KEY } });
      await prisma.hrOpsSetting.upsert({ where: { key: SINCE_KEY }, create: { key: SINCE_KEY, value: later }, update: { value: later } });
      try {
        const line = await prisma.finBankTxn.create({
          data: { bankAccountId: ids.bank, date: new Date(`${today}T00:00:00Z`), description: `UPI CREDIT SYNTHETIC EARLY ${U}`, credit: 31313, dedupeHash: `early-${U}`, createdAt: ist(later, "09:00") },
        });
        // The Daily close matches before it shows (S17).
        await autoMatchReceipts(ist(later, "12:00"));
        expect(await prisma.finReceiptMatch.findUnique({ where: { paymentId: receipt.id } })).toMatchObject({ bankTxnId: line.id, how: "AMOUNT_DATE" });
        const v = await closeView(ist(later, "12:00"));
        expect(v.rows.some((r) => r.refId === line.id)).toBe(false);
        // The older receipt is used to match, never asked about or counted.
        expect(v.rows.some((r) => r.refId === receipt.id)).toBe(false);
        expect(v.receipts).toBe(0);
      } finally {
        if (before) await prisma.hrOpsSetting.update({ where: { key: SINCE_KEY }, data: { value: before.value as string } });
        else await prisma.hrOpsSetting.delete({ where: { key: SINCE_KEY } });
      }
    },
    T,
  );
});

describe("finance-ops: test 8, unexplained receipts block the Daily close, and a missing close reaches the MD", () => {
  it(
    "refuses to close until everything is explained, then closes once",
    async () => {
      const inv = await eventInvoice(shiftDayKey(today, 110));
      await prisma.payment.create({ data: { invoiceId: inv.id, amount: 40000, method: "CASH", status: "COMPLETED", paidAt: new Date(), receiptNumber: `RCPT-F3C-${U}` } });
      as(ids.fin, "FINANCE");
      let v = await closeView(new Date());
      expect(v.rows.some((r) => r.kind === "CASH_NOT_BANKED" && r.amount === 40000)).toBe(true);
      expect(v.left).toBeGreaterThan(0);
      expect(await closeDay()).toMatchObject({ success: false, error: expect.stringMatching(/still need/) });

      // A deposit needs its slip number.
      const cash = v.rows.find((r) => r.kind === "CASH_NOT_BANKED" && r.amount === 40000)!;
      expect(await explainReceipt({ kind: cash.kind, refId: cash.refId, answer: "DEPOSITED" })).toMatchObject({ success: false, error: expect.stringMatching(/slip/) });

      for (const r of v.rows.filter((x) => !x.answered)) {
        const res =
          r.kind === "CASH_NOT_BANKED" ? await explainReceipt({ kind: r.kind, refId: r.refId, answer: "DEPOSITED", slipRef: "SLIP-001" })
          : r.kind === "BANK_NO_RECEIPT" ? await explainReceipt({ kind: r.kind, refId: r.refId, answer: "NOT_A_RECEIPT", note: "Synthetic test credit, not a customer" })
          : await explainReceipt({ kind: r.kind, refId: r.refId, answer: "BANK_DELAYED", note: "Waiting for the bank" });
        expect(res).toEqual({ success: true, data: null });
      }
      v = await closeView(new Date());
      expect(v.left).toBe(0);
      expect(await closeDay()).toEqual({ success: true, data: { day: today } });
      expect(await closeDay()).toMatchObject({ success: false, error: expect.stringMatching(/already closed/) });
      // The MD cannot close for Finance.
      as(ids.md, "SUPER_ADMIN");
      expect((await closeDay()).success).toBe(false);
    },
    T,
  );

  it(
    "a close not sent reminds Finance at 18:30 and reaches the MD at 10:30 the next working day",
    async () => {
      const D = nextWeekday(shiftDayKey(today, 120), 2); // a Tuesday
      await tick(ist(D, "18:35"));
      const item = await prisma.finChaseItem.findUniqueOrThrow({ where: { key: `CLOSE_MISSING|${D}|${D}` } });
      expect(await prisma.hrOpsDelivery.count({ where: { userId: ids.fin, entityId: item.id, dedupeKey: { contains: "|close-reminder|" } } })).toBe(2);
      expect(await mdMessages("md-close-missing", item.id)).toHaveLength(0);
      await tick(ist(shiftDayKey(D, 1), "10:25"));
      expect(await mdMessages("md-close-missing", item.id)).toHaveLength(0);
      await tick(ist(shiftDayKey(D, 1), "10:31"));
      expect(await mdMessages("md-close-missing", item.id)).toHaveLength(2);
    },
    T,
  );

  it(
    "everything stays as before while the switch is off",
    async () => {
      await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: false } });
      try {
        as(ids.fin, "FINANCE");
        expect(await closeDay()).toEqual({ success: false, error: "Finance controls are switched off." });
        const inv = await eventInvoice(shiftDayKey(today, 130), 500000);
        // No cash limit while off.
        expect((await recordPayment({ invoiceId: inv.id, amount: 250000, method: "CASH" })).success).toBe(true);
      } finally {
        await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: true } });
      }
    },
    T,
  );
});

describe("finance-ops: customer reminders over WhatsApp (owner decision, 22 Dec)", () => {
  const TEMPLATE = "vg_payment_due_reminder";
  const sendsFor = (invoiceId: string) => whatsappSends.filter((c) => c.params?.link?.endsWith(`/pay/${invoiceId}`));
  const rows = (invoiceId: string) => prisma.finCustomerReminder.findMany({ where: { invoiceId }, orderBy: { stage: "desc" } });

  it(
    "ships log-only: no template saved, and outside production nothing is sent even with one saved",
    async () => {
      await prisma.hrOpsSetting.deleteMany({ where: { key: REMINDER_TEMPLATE_KEY } });
      expect(await remindersLiveTemplate()).toBeNull();
      await prisma.hrOpsSetting.create({ data: { key: REMINDER_TEMPLATE_KEY, value: TEMPLATE } });
      try {
        expect(await remindersLiveTemplate()).toBeNull(); // not production: the HR-ops sandbox rule
        const E = nextWeekday(shiftDayKey(today, 140), 6);
        const inv = await eventInvoice(E, 100000, ids.phoneContact);
        await tick(ist(shiftDayKey(E, -15), "10:30"));
        expect((await rows(inv.id)).map((r) => r.status)).toEqual(["LOGGED"]);
        expect(sendsFor(inv.id)).toHaveLength(0);
      } finally {
        await prisma.hrOpsSetting.deleteMany({ where: { key: REMINDER_TEMPLATE_KEY } });
      }
    },
    T,
  );

  it(
    "when sending is on: each reminder goes once, with the values in template order; ones logged earlier never go",
    async () => {
      const E = nextWeekday(shiftDayKey(today, 150), 6);
      const inv = await eventInvoice(E, 100000, ids.phoneContact);
      // 15 days before, sending off: logged only.
      await runFinanceOpsTick(ist(shiftDayKey(E, -15), "10:30"), { liveTemplate: null });
      // Sending switched on the next day: the 15-day reminder must not go out now.
      await runFinanceOpsTick(ist(shiftDayKey(E, -14), "10:30"), { liveTemplate: TEMPLATE });
      expect(sendsFor(inv.id)).toHaveLength(0);
      expect((await rows(inv.id)).map((r) => [r.stage, r.status])).toEqual([[15, "LOGGED"]]);

      // 7 days before, sending on: queued and sent in the same tick, once.
      await runFinanceOpsTick(ist(shiftDayKey(E, -7), "10:30"), { liveTemplate: TEMPLATE });
      await runFinanceOpsTick(ist(shiftDayKey(E, -7), "10:35"), { liveTemplate: TEMPLATE });
      const sent = sendsFor(inv.id);
      expect(sent).toHaveLength(1);
      expect(sent[0].template).toBe(TEMPLATE);
      expect(sent[0].language).toBe("en");
      expect(Object.keys(sent[0].params!)).toEqual(["amount", "dueDate", "eventDate", "link"]);
      expect(Object.values(sent[0].params!)[0]).toBe("₹80,000");
      const r7 = (await rows(inv.id)).find((r) => r.stage === 7)!;
      expect(r7).toMatchObject({ status: "SENT", template: TEMPLATE });
      expect(r7.sentAt).not.toBeNull();
      expect(await prisma.whatsAppMessage.count({ where: { contactId: ids.phoneContact, templateName: TEMPLATE, status: "SENT" } })).toBeGreaterThanOrEqual(1);
    },
    T,
  );

  it(
    "four workers at once send it once",
    async () => {
      const E = nextWeekday(shiftDayKey(today, 160), 6);
      const inv = await eventInvoice(E, 100000, ids.phoneContact);
      const now = ist(today, "12:00"); // sending happens only 10:00–19:00 IST
      await prisma.finCustomerReminder.create({ data: { invoiceId: inv.id, stage: 15, eventDay: E, amount: 80000, dueDay: shiftDayKey(E, -15), link: `https://app.example.test/pay/${inv.id}`, text: "x", status: "QUEUED", template: TEMPLATE, createdAt: now } });
      await Promise.all([1, 2, 3, 4].map(() => sendQueuedReminders(now, TEMPLATE)));
      expect(sendsFor(inv.id)).toHaveLength(1);
      expect((await rows(inv.id))[0].status).toBe("SENT");
    },
    T,
  );

  it(
    "re-checks just before sending: paid, cancelled, opted out, too old, or sending switched off are skipped",
    async () => {
      const now = ist(today, "12:00"); // sending happens only 10:00–19:00 IST
      const queue = async (inv: { id: string }, createdAt = now) =>
        prisma.finCustomerReminder.create({ data: { invoiceId: inv.id, stage: 7, eventDay: today, amount: 50000, link: `https://app.example.test/pay/${inv.id}`, text: "x", status: "QUEUED", template: TEMPLATE, createdAt } });
      const paid = await eventInvoice(shiftDayKey(today, 170), 100000, ids.phoneContact);
      await prisma.invoice.update({ where: { id: paid.id }, data: { balanceDue: 0, paidAmount: 100000, status: "PAID" } });
      const cancelled = await eventInvoice(shiftDayKey(today, 171), 100000, ids.phoneContact);
      await prisma.booking.update({ where: { id: cancelled.bookingId! }, data: { status: "CANCELLED" } });
      const old = await eventInvoice(shiftDayKey(today, 172), 100000, ids.phoneContact);
      const optContact = await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Opted ${U}`, phone: `+9197${String(U).slice(-8)}` } });
      const optUser = await prisma.user.create({ data: { email: `finops3-cust-${U}@test.local`, name: "Synthetic customer", role: "CLIENT", notificationPreferences: [{ key: "payment_due", emailEnabled: true, smsEnabled: false, whatsappEnabled: false }] } });
      await prisma.customerLink.create({ data: { contactId: optContact.id, userId: optUser.id, method: "STAFF" } });
      const opted = await eventInvoice(shiftDayKey(today, 173), 100000, optContact.id);
      const off = await eventInvoice(shiftDayKey(today, 174), 100000, ids.phoneContact);
      await Promise.all([queue(paid), queue(cancelled), queue(old, new Date(now.getTime() - 2 * 86_400_000)), queue(opted)]);
      await sendQueuedReminders(now, TEMPLATE);
      await queue(off);
      await sendQueuedReminders(now, null);
      const why = async (inv: { id: string }) => (await rows(inv.id))[0];
      expect(await why(paid)).toMatchObject({ status: "SKIPPED", error: "Invoice is not open" });
      expect(await why(cancelled)).toMatchObject({ status: "SKIPPED", error: "Booking cancelled" });
      expect(await why(old)).toMatchObject({ status: "SKIPPED", error: "Too old to send" });
      expect(await why(opted)).toMatchObject({ status: "SKIPPED", error: "Customer switched WhatsApp off" });
      expect(await why(off)).toMatchObject({ status: "SKIPPED", error: "Sending was switched off" });
      for (const inv of [paid, cancelled, old, opted, off]) expect(sendsFor(inv.id)).toHaveLength(0);
    },
    T,
  );
});

describe("finance-ops: vendor bill due dates (owner decision, 22 Dec)", () => {
  it(
    "Finance enters a due date on a new bill and sets one on an existing bill; off switch and bad dates refused",
    async () => {
      as(ids.fin, "FINANCE");
      const D = shiftDayKey(today, 30);
      const made = await createVendorBill({ vendorId: ids.vendor, amount: 12345, dueDate: D, description: "Synthetic flowers" });
      expect(made.success).toBe(true);
      const id = made.success ? made.data.id : "";
      expect((await prisma.vendorBill.findUniqueOrThrow({ where: { id } })).dueDate?.toISOString().slice(0, 10)).toBe(D);
      expect(await setVendorBillDueDate(id, "2027-02-30")).toMatchObject({ success: false, error: expect.stringMatching(/not a valid date/) });
      expect(await setVendorBillDueDate(id, shiftDayKey(D, 2))).toEqual({ success: true, data: { dueDate: shiftDayKey(D, 2) } });
      expect(await setVendorBillDueDate(id, null)).toEqual({ success: true, data: { dueDate: null } });
      await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: false } });
      try {
        expect(await setVendorBillDueDate(id, D)).toEqual({ success: false, error: "Finance controls are switched off." });
        const plain = await createVendorBill({ vendorId: ids.vendor, amount: 777, dueDate: D });
        expect(plain.success && (await prisma.vendorBill.findUniqueOrThrow({ where: { id: plain.data.id } })).dueDate).toBeNull();
      } finally {
        await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: true } });
      }
    },
    T,
  );

  it(
    "a bill due within 3 days goes on Finance's list, reaches the MD a day before, and leaves when the date is cleared",
    async () => {
      const D = nextWeekday(shiftDayKey(today, 200), 5); // a Friday
      const bill = await prisma.vendorBill.create({ data: { billNumber: `VB-F3D-${U}`, vendorId: ids.vendor, amount: 40000, status: "APPROVED", createdById: ids.fin, dueDate: new Date(`${D}T00:00:00Z`), createdAt: ist(shiftDayKey(D, -20), "12:00") } });
      const item = () => prisma.finChaseItem.findUnique({ where: { key: `BILL_DUE_SOON|${bill.id}|${D}` } });
      await runFinanceOpsTick(ist(shiftDayKey(D, -4), "10:30"), { liveTemplate: null });
      expect(await item()).toBeNull();
      await runFinanceOpsTick(ist(shiftDayKey(D, -3), "10:30"), { liveTemplate: null });
      const i = (await item())!;
      expect(i).toMatchObject({ status: "OPEN", rule: "BILL_DUE_SOON", link: "/finance/payment-runs" });
      expect(Number(i.amount)).toBe(40000);
      expect(i.mdAt).toEqual(ist(shiftDayKey(D, -1), "10:00"));
      as(ids.fin, "FINANCE");
      expect((await setVendorBillDueDate(bill.id, null)).success).toBe(true);
      await runFinanceOpsTick(ist(shiftDayKey(D, -3), "11:30"), { liveTemplate: null });
      expect(await item()).toMatchObject({ status: "RESOLVED", resolvedHow: "Cleared" });
    },
    T,
  );

  it(
    "a payment without proof reaches the MD 2 days before its bill is due",
    async () => {
      const D = nextWeekday(shiftDayKey(today, 210), 5); // a Friday: 2 days before is a Wednesday
      const bill = await prisma.vendorBill.create({ data: { billNumber: `VB-F3P-${U}`, vendorId: ids.vendor, amount: 25000, status: "APPROVED", createdById: ids.fin, dueDate: new Date(`${D}T00:00:00Z`) } });
      const payout = await prisma.payout.create({ data: { type: "VENDOR_PAYMENT", amount: 25000, vendorId: ids.vendor, billId: bill.id, createdById: ids.fin, description: "Synthetic payment, no proof" } });
      await runFinanceOpsTick(new Date(), { liveTemplate: null });
      const i = await prisma.finChaseItem.findUniqueOrThrow({ where: { key: `BILL_NO_PROOF|${payout.id}|open` } });
      expect(i.mdAt).toEqual(ist(shiftDayKey(D, -2), "10:00"));
      expect(i.detail).toMatch(/Bill due/);
    },
    T,
  );
});

describe("finance-ops: an older invoice, known only by its quotation (the quotation names the invoice, not the other way round)", () => {
  /** An invoice with no booking and no quotation of its own; a quotation points at it. */
  async function olderInvoice(eventDay: string, total = 60000) {
    seq += 1;
    const inv = await prisma.invoice.create({
      data: { invoiceNumber: `INV-F3-${U}-${seq}`, status: "SENT", dueDate: new Date(`${eventDay}T00:00:00Z`), subtotal: total, totalAmount: total, balanceDue: total, contactId: ids.contact, createdById: ids.sales },
    });
    const quote = await prisma.salesQuotation.create({
      data: { quoteNumber: `VG-Q-F3-${U}-${seq}`, status: "CONVERTED", inputsJson: {}, venueId: ids.venue, eventDate: new Date(`${eventDay}T12:00:00+05:30`), occasion: "Synthetic shower", invoiceId: inv.id, createdById: ids.sales },
    });
    return { inv, quote };
  }

  it(
    "is counted in Finance: Today and chased",
    async () => {
      const E = shiftDayKey(today, 2);
      const before = await todayView(new Date());
      const { inv } = await olderInvoice(E);
      await runFinanceOpsTick(new Date(), { liveTemplate: null });
      const after = await todayView(new Date());
      expect(after.collect.events - before.collect.events).toBe(1);
      expect(after.collect.toCollect - before.collect.toCollect).toBe(60000);
      const item = await prisma.finChaseItem.findFirst({ where: { entityId: inv.id } });
      expect(item).toMatchObject({ rule: "BALANCE_3", status: "OPEN", eventDay: E });
      expect(item!.detail).toMatch(/Synthetic shower at Synthetic Hall/);
    },
    T,
  );

  it(
    "counts its cash with the event's other invoices, and names the event on its receipts",
    async () => {
      const { inv, quote } = await olderInvoice(shiftDayKey(today, 60));
      seq += 1;
      const second = await prisma.invoice.create({
        data: { invoiceNumber: `INV-F3-${U}-${seq}`, status: "SENT", dueDate: new Date(), subtotal: 50000, totalAmount: 50000, balanceDue: 50000, contactId: ids.contact, createdById: ids.sales, salesQuotationId: quote.id },
      });
      const pay = (invoiceId: string, amount: number, n: number) =>
        prisma.payment.create({ data: { amount, method: "CASH", status: "COMPLETED", paidAt: new Date(), invoiceId, receiptNumber: `RCT-F3-OLD-${U}-${n}` } });
      const first = await pay(inv.id, 30000, 1);
      await pay(second.id, 20000, 2);
      expect(await cashSoFarForEvent(inv.id)).toBe(50000);
      expect(await cashSoFarForEvent(second.id)).toBe(50000);
      expect((await loadReceipts(today)).find((r) => r.id === first.id)?.label).toMatch(/Synthetic shower at Synthetic Hall/);
    },
    T,
  );
});
