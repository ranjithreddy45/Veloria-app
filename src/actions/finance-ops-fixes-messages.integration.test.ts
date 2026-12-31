// finance-ops review fixes (messages, matching, dates) against a real Postgres.
// Time is passed in (simulated `now`). Synthetic data only, *_test databases
// only. Nothing is sent: WhatsApp is mocked and the outbox sandboxes the rest.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => {} }));
vi.mock("@/lib/payments/apply-capture", async (orig) => ({ ...(await orig<object>()), notifyCustomerOfPayment: async () => {} }));
const whatsappSends = vi.hoisted(() => [] as { to: string; template?: string; params?: Record<string, string> }[]);
vi.mock("@/lib/integrations/whatsapp", async (orig) => ({
  ...(await orig<object>()),
  sendWhatsApp: async (p: { to: string; template?: string; params?: Record<string, string> }) => {
    whatsappSends.push(p);
    return { success: true, messageId: `wamid.fix.${whatsappSends.length}` };
  },
}));
// Lets a test make the outbox fail for one tick.
const outbox = vi.hoisted(() => ({ fail: false }));
vi.mock("@/lib/hr-ops/server/engine-runner", async (orig) => {
  const m = await orig<typeof import("@/lib/hr-ops/server/engine-runner")>();
  return { ...m, enqueue: (...a: Parameters<typeof m.enqueue>) => (outbox.fail ? Promise.reject(new Error("outbox down (test)")) : m.enqueue(...a)) };
});

import { prisma } from "@/lib/prisma";
import { installFinanceOpsGuards } from "@/lib/finance-ops/db-guards";
import { runFinanceOpsTick } from "@/lib/finance-ops/server/chase-runner";
import { autoMatchReceipts, closeView, linkReceipt } from "@/lib/finance-ops/server/close";
import { loadEventDues, SINCE_KEY } from "@/lib/finance-ops/server/receivables";
import { REMINDER_LIVE_SINCE_KEY, sendQueuedReminders } from "@/lib/finance-ops/server/reminders";
import { istDayKey, shiftDayKey, weekdayOf } from "@/lib/hr-ops/calendar";
import { giveDate, importStatement } from "./finance-ops-daily.actions";
import { addDuePayment, approveCorporateCredit, recordCorporateCredit } from "./finance-ops-money.actions";
import { refundPayment, requestPaymentCancellation } from "./invoice-cancel.actions";
import { importBankCsv } from "./finance-bank.actions";
import { setHrOpsFlag } from "./hr-ops-admin.actions";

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
const TEMPLATE = "vg_payment_due_reminder";
const ist = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`);
const today = istDayKey(new Date());

const ids = { md: "", fin: "", sales: "", head: "", contact: "", phoneContact: "", venue: "", bank: "", gl: "" };
const as = (id: string, role = "STAFF") => {
  session.user = { id, role, name: `user-${id.slice(-4)}` };
};
const setFlag = (enabled: boolean) => prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled } });

function nextWeekday(from: string, dow: number): string {
  let d = from;
  while (weekdayOf(d) !== dow) d = shiftDayKey(d, 1);
  return d;
}

let seq = 0;
async function eventInvoice(eventDay: string, total = 100000, contactId = ids.contact, bookingId?: string) {
  seq += 1;
  const bk = bookingId
    ? { id: bookingId }
    : await prisma.booking.create({
        data: { bookingNumber: `BK-FX-${U}-${seq}`, eventName: "Synthetic party", eventType: "WEDDING", date: new Date(`${eventDay}T00:00:00Z`), timeSlot: "EVENING", guestCount: 100, totalAmount: total, venueId: ids.venue, contactId, createdById: ids.fin },
      });
  return prisma.invoice.create({
    data: {
      invoiceNumber: `INV-FX-${U}-${seq}`, status: "SENT", dueDate: new Date(`${eventDay}T00:00:00Z`), subtotal: total, totalAmount: total, balanceDue: total, contactId, createdById: ids.sales, bookingId: bk.id,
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

const reminders = (invoiceId: string) => prisma.finCustomerReminder.findMany({ where: { invoiceId }, orderBy: { stage: "desc" } });
const sendsFor = (invoiceId: string) => whatsappSends.filter((s) => Object.values(s.params ?? {}).some((v) => v.endsWith(`/pay/${invoiceId}`)));

/**
 * Finance cancels with a reason (the database wants one). Finance is a payment
 * manager, so its request is approved at once through approvePaymentCancellation.
 */
async function cancelReceipt(paymentId: string) {
  as(ids.fin, "FINANCE");
  return requestPaymentCancellation(paymentId, "Wrong amount; a corrected receipt follows");
}

/** A completed receipt today and a bank credit for it, matched by the Daily close. */
async function matchedReceipt(base: number) {
  const amount = base + (U % 997); // unique to this run
  const inv = await eventInvoice(shiftDayKey(today, 400 + seq), 500000);
  const p = await prisma.payment.create({ data: { invoiceId: inv.id, amount, method: "UPI", status: "COMPLETED", paidAt: new Date(), receiptNumber: `RCPT-FX-${U}-${++seq}` } });
  const line = await prisma.finBankTxn.create({ data: { bankAccountId: ids.bank, date: new Date(`${today}T00:00:00Z`), description: `UPI CREDIT SYNTHETIC FX ${U}-${seq}`, credit: amount, dedupeHash: `fx-${U}-${seq}` } });
  await autoMatchReceipts(new Date());
  expect(await prisma.finReceiptMatch.findUnique({ where: { paymentId: p.id } })).toMatchObject({ bankTxnId: line.id });
  return { inv, p, line };
}

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installFinanceOpsGuards(prisma);
  const mk = (tag: string, role: "SUPER_ADMIN" | "FINANCE" | "SALES_EXEC" | "SALES_HEAD") => prisma.user.create({ data: { email: `finfix-${tag}-${U}@test.local`, name: `Fin-fix ${tag}`, role } });
  const [md, fin, sales] = await Promise.all([mk("md", "SUPER_ADMIN"), mk("fin", "FINANCE"), mk("sales", "SALES_EXEC")]);
  Object.assign(ids, { md: md.id, fin: fin.id, sales: sales.id });
  await prisma.hrOpsRoleGrant.createMany({ data: [{ userId: md.id, role: "CEO" }, { userId: fin.id, role: "FINANCE" }] });
  ids.contact = (await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Host ${U}` } })).id;
  ids.phoneContact = (await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Phone ${U}`, phone: `+9196${String(U).slice(-8)}` } })).id;
  ids.venue = (await prisma.venue.create({ data: { name: `Synthetic Hall FX ${U}`, capacity: 300, pricePerSlot: 100000 } })).id;
  ids.gl = (await prisma.finAccount.create({ data: { code: `TX-${U}`, name: "Synthetic bank GL", type: "ASSET" } })).id;
  ids.bank = (await prisma.finBankAccount.create({ data: { name: `Synthetic bank FX ${U}`, glAccountId: ids.gl } })).id;
  await prisma.hrOpsSetting.upsert({ where: { key: SINCE_KEY }, create: { key: SINCE_KEY, value: today }, update: { value: today } });
  await prisma.hrOpsSetting.deleteMany({ where: { key: REMINDER_LIVE_SINCE_KEY } });
  await prisma.hrOpsFlag.upsert({ where: { key: "finance_ops" }, create: { key: "finance_ops", enabled: true }, update: { enabled: true } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await setFlag(false);
  await prisma.hrOpsSetting.deleteMany({ where: { key: REMINDER_LIVE_SINCE_KEY } });
  await prisma.user.updateMany({ where: { id: { in: [ids.head].filter(Boolean) } }, data: { isActive: false } });
  await prisma.hrOpsRoleGrant.updateMany({ where: { userId: { in: [ids.md, ids.fin] }, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.$disconnect();
});

describe("fix 1: customer reminders only by day, and switching sending on releases no backlog", () => {
  it(
    "nothing is written at night on any day; 10:00 to 19:00 only",
    async () => {
      const E = nextWeekday(shiftDayKey(today, 300), 6);
      const inv = await eventInvoice(E);
      // 10 days before (inside the 15-day stage): night ticks write nothing.
      await runFinanceOpsTick(ist(shiftDayKey(E, -10), "02:05"), { liveTemplate: null });
      await runFinanceOpsTick(ist(shiftDayKey(E, -10), "23:35"), { liveTemplate: null });
      await runFinanceOpsTick(ist(shiftDayKey(E, -10), "19:00"), { liveTemplate: null });
      expect(await reminders(inv.id)).toHaveLength(0);
      await runFinanceOpsTick(ist(shiftDayKey(E, -9), "10:00"), { liveTemplate: null });
      expect((await reminders(inv.id)).map((r) => [r.stage, r.status])).toEqual([[15, "LOGGED"]]);
    },
    T,
  );

  it(
    "sending switched on: an event already inside a stage is not sent; the next stage it reaches is",
    async () => {
      await prisma.hrOpsSetting.deleteMany({ where: { key: REMINDER_LIVE_SINCE_KEY } });
      const E = nextWeekday(shiftDayKey(today, 310), 6);
      const inv = await eventInvoice(E, 100000, ids.phoneContact);
      // Sending goes on 10 days before: the 15-day stage was reached before that.
      const on = ist(shiftDayKey(E, -10), "10:30");
      await runFinanceOpsTick(on, { liveTemplate: TEMPLATE });
      expect(sendsFor(inv.id)).toHaveLength(0);
      expect(await reminders(inv.id)).toMatchObject([{ stage: 15, status: "LOGGED", error: "The event reached this stage before sending was switched on" }]);
      const since = await prisma.hrOpsSetting.findUniqueOrThrow({ where: { key: REMINDER_LIVE_SINCE_KEY } });
      expect(since.value).toEqual({ at: on.toISOString(), template: TEMPLATE });

      // 7 days before: reached after sending went on, so it goes, once.
      await runFinanceOpsTick(ist(shiftDayKey(E, -7), "10:30"), { liveTemplate: TEMPLATE });
      await runFinanceOpsTick(ist(shiftDayKey(E, -7), "11:00"), { liveTemplate: TEMPLATE });
      expect(sendsFor(inv.id)).toHaveLength(1);
      expect((await reminders(inv.id)).find((r) => r.stage === 7)).toMatchObject({ status: "SENT", template: TEMPLATE });

      // Switched off and on again: the clock restarts.
      await runFinanceOpsTick(ist(shiftDayKey(E, -6), "10:30"), { liveTemplate: null });
      expect(await prisma.hrOpsSetting.findUnique({ where: { key: REMINDER_LIVE_SINCE_KEY } })).toBeNull();
    },
    T,
  );

  it(
    "a queued reminder waits through the night and is not sent before 10:00",
    async () => {
      const E = nextWeekday(shiftDayKey(today, 320), 6);
      const inv = await eventInvoice(E, 100000, ids.phoneContact);
      const queuedAt = ist(shiftDayKey(E, -7), "18:58");
      await prisma.finCustomerReminder.create({ data: { invoiceId: inv.id, stage: 7, eventDay: E, amount: 80000, dueDay: shiftDayKey(E, -2), link: `https://app.example.test/pay/${inv.id}`, text: "x", status: "QUEUED", template: TEMPLATE, createdAt: queuedAt } });
      await sendQueuedReminders(ist(shiftDayKey(E, -7), "21:00"), TEMPLATE);
      await sendQueuedReminders(ist(shiftDayKey(E, -6), "07:00"), TEMPLATE);
      expect((await reminders(inv.id))[0].status).toBe("QUEUED");
      expect(sendsFor(inv.id)).toHaveLength(0);
      await sendQueuedReminders(ist(shiftDayKey(E, -6), "10:05"), TEMPLATE);
      expect((await reminders(inv.id))[0].status).toBe("SENT");
    },
    T,
  );

  it(
    "an event with two invoices gets one reminder per stage (the larger), the other is skipped with a reason",
    async () => {
      const E = nextWeekday(shiftDayKey(today, 330), 6);
      const big = await eventInvoice(E, 100000);
      const small = await eventInvoice(E, 40000, ids.contact, big.bookingId!);
      await runFinanceOpsTick(ist(shiftDayKey(E, -7), "10:30"), { liveTemplate: null });
      await runFinanceOpsTick(ist(shiftDayKey(E, -7), "11:30"), { liveTemplate: null });
      expect((await reminders(big.id)).map((r) => [r.stage, r.status])).toEqual([[7, "LOGGED"]]);
      expect(await reminders(small.id)).toMatchObject([{ stage: 7, status: "SKIPPED", error: "Another invoice for this event was reminded at this stage" }]);
    },
    T,
  );
});

describe("fix 3: a cancelled booking is not money to collect", () => {
  it(
    "is not chased, reminded or counted, and its open items resolve as Booking cancelled",
    async () => {
      const E = nextWeekday(shiftDayKey(today, 340), 6);
      const inv = await eventInvoice(E);
      await runFinanceOpsTick(ist(shiftDayKey(E, -15), "10:30"), { liveTemplate: null });
      const item = await prisma.finChaseItem.findFirstOrThrow({ where: { entityId: inv.id, status: "OPEN" } });
      await prisma.booking.update({ where: { id: inv.bookingId! }, data: { status: "CANCELLED" } }); // invoice stays open, as cancelBooking leaves it
      expect(await loadEventDues({ invoiceIds: [inv.id] })).toEqual([]);
      await runFinanceOpsTick(ist(shiftDayKey(E, -14), "10:30"), { liveTemplate: null });
      expect(await prisma.finChaseItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ status: "RESOLVED", resolvedHow: "Booking cancelled" });
      await runFinanceOpsTick(ist(shiftDayKey(E, -7), "10:30"), { liveTemplate: null });
      await runFinanceOpsTick(ist(shiftDayKey(E, -3), "10:30"), { liveTemplate: null });
      expect((await reminders(inv.id)).map((r) => r.stage)).toEqual([15]);
      expect(await prisma.finChaseItem.count({ where: { entityId: inv.id, status: "OPEN" } })).toBe(0);
    },
    T,
  );
});

describe("fix 4: a cancelled or refunded receipt gives its bank line back (switch on only)", () => {
  it(
    "cancel: the match goes and the line is free, so the corrected receipt matches it",
    async () => {
      const { inv, p, line } = await matchedReceipt(41_101);
      expect(await cancelReceipt(p.id)).toMatchObject({ success: true });
      expect(await prisma.finReceiptMatch.findUnique({ where: { paymentId: p.id } })).toBeNull();
      expect(await prisma.finBankTxn.findUniqueOrThrow({ where: { id: line.id } })).toMatchObject({ status: "UNMATCHED", matchedEntryId: null });
      const fixed = await prisma.payment.create({ data: { invoiceId: inv.id, amount: Number(p.amount), method: "UPI", status: "COMPLETED", paidAt: new Date(), receiptNumber: `RCPT-FX-${U}-fix` } });
      await autoMatchReceipts(new Date());
      expect(await prisma.finReceiptMatch.findUnique({ where: { paymentId: fixed.id } })).toMatchObject({ bankTxnId: line.id });
    },
    T,
  );

  it(
    "refund: the match goes and the line is free",
    async () => {
      const { p, line } = await matchedReceipt(41_202);
      as(ids.md, "SUPER_ADMIN");
      expect(await refundPayment(p.id, "Synthetic refund for the test")).toMatchObject({ success: true });
      expect(await prisma.finReceiptMatch.findUnique({ where: { paymentId: p.id } })).toBeNull();
      expect((await prisma.finBankTxn.findUniqueOrThrow({ where: { id: line.id } })).status).toBe("UNMATCHED");
    },
    T,
  );

  it(
    "switch off: cancelling and refunding behave exactly as before (the match and the line are left alone)",
    async () => {
      const a = await matchedReceipt(41_303);
      const b = await matchedReceipt(41_404);
      await setFlag(false);
      try {
        expect(await cancelReceipt(a.p.id)).toMatchObject({ success: true });
        expect(await refundPayment(b.p.id, "Synthetic refund for the test")).toMatchObject({ success: true });
      } finally {
        await setFlag(true);
      }
      for (const x of [a, b]) {
        expect(await prisma.finReceiptMatch.findUnique({ where: { paymentId: x.p.id } })).toMatchObject({ bankTxnId: x.line.id });
        expect((await prisma.finBankTxn.findUniqueOrThrow({ where: { id: x.line.id } })).status).toBe("MATCHED");
      }
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: a.p.id } })).status).toBe("CANCELLED");
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: b.p.id } })).status).toBe("REFUNDED");
    },
    T,
  );
});

describe("fix 5: a receipt matched on the bank page counts as matched", () => {
  it(
    "is not asked about in the Daily close and cannot take a second line",
    async () => {
      const inv = await eventInvoice(shiftDayKey(today, 125), 500000);
      const p = await prisma.payment.create({ data: { invoiceId: inv.id, amount: 42_505, method: "UPI", status: "COMPLETED", paidAt: new Date(), receiptNumber: `RCPT-FX-${U}-bank` } });
      const entry = await prisma.finJournalEntry.create({ data: { entryNo: `FX-${U}`, fy: "TEST", date: new Date(), sourceModule: "RECEIVABLE", sourceRefId: p.id, status: "POSTED", narration: "Synthetic receipt" } });
      const onBankPage = await prisma.finBankTxn.create({ data: { bankAccountId: ids.bank, date: new Date(`${today}T00:00:00Z`), description: `NEFT SYNTHETIC FX BANKPAGE ${U}`, credit: 42_505, dedupeHash: `fx-bp-${U}`, status: "MATCHED", matchedEntryId: entry.id } });
      const second = await prisma.finBankTxn.create({ data: { bankAccountId: ids.bank, date: new Date(`${today}T00:00:00Z`), description: `UPI SYNTHETIC FX SECOND ${U}`, credit: 42_505, dedupeHash: `fx-2nd-${U}` } });

      await autoMatchReceipts(new Date());
      expect(await prisma.finReceiptMatch.findUnique({ where: { paymentId: p.id } })).toBeNull();
      expect((await prisma.finBankTxn.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("UNMATCHED");
      expect(await linkReceipt(p.id, second.id, "MANUAL", ids.fin, "test")).toBe(false);

      // Tomorrow, a receipt with no money would need an answer: this one does not.
      const v = await closeView(ist(shiftDayKey(today, 1), "12:00"));
      expect(v.rows.some((r) => r.refId === p.id)).toBe(false);
      // Reconciled lines count too.
      await prisma.finBankTxn.update({ where: { id: onBankPage.id }, data: { status: "RECONCILED" } });
      expect(await linkReceipt(p.id, second.id, "MANUAL", ids.fin, "test")).toBe(false);
    },
    T,
  );
});

describe("leads: corporate credit, impossible dates, the Sales Head message", () => {
  it(
    "the MD's approval is for exactly what the MD saw: a correction in between is not approved unseen",
    async () => {
      const inv = await eventInvoice(shiftDayKey(today, 130), 300000);
      const creditDay = shiftDayKey(today, 160);
      as(ids.fin, "FINANCE");
      const first = await recordCorporateCredit({ invoiceId: inv.id, poNumber: "PO-SYN-FX-1", creditDate: creditDay });
      expect(first.success).toBe(true);
      const seenId = first.success ? first.data.id : "";
      // Finance corrects it while the MD has the old one on screen.
      const second = await recordCorporateCredit({ invoiceId: inv.id, poNumber: "PO-SYN-FX-2", creditDate: shiftDayKey(creditDay, 30) });
      expect(second.success).toBe(true);
      const newId = second.success ? second.data.id : "";
      expect(newId).not.toBe(seenId);
      as(ids.md, "SUPER_ADMIN");
      expect(await approveCorporateCredit({ id: seenId })).toEqual({ success: false, error: "Nothing to approve: it was approved or removed already." });
      expect(await prisma.finCorporateCredit.findUniqueOrThrow({ where: { id: newId } })).toMatchObject({ approvedAt: null, poNumber: "PO-SYN-FX-2" });
      expect((await approveCorporateCredit({ id: newId })).success).toBe(true);
      expect(await prisma.finCorporateCredit.count({ where: { invoiceId: inv.id, revokedAt: null } })).toBe(1);
    },
    T,
  );

  it(
    "31 February is refused everywhere a finance-ops day is typed, and skipped in a statement while the switch is on",
    async () => {
      const E = nextWeekday(shiftDayKey(today, 350), 6);
      const inv = await eventInvoice(E);
      await runFinanceOpsTick(ist(shiftDayKey(E, -15), "10:30"), { liveTemplate: null });
      const item = await prisma.finChaseItem.findFirstOrThrow({ where: { entityId: inv.id, status: "OPEN" } });
      as(ids.fin, "FINANCE");
      expect(await giveDate({ itemId: item.id, day: "2027-02-31", note: "Customer said end of February" })).toEqual({ success: false, error: "Pick a date." });
      expect(await recordCorporateCredit({ invoiceId: inv.id, poNumber: "PO-SYN-FX-D", creditDate: "2099-02-31" })).toMatchObject({ success: false });
      expect(await addDuePayment({ kind: "TAX", label: "GST for February", amount: 1000, dueDate: "2099-02-31" })).toEqual({ success: false, error: "Enter the due date." });

      const csv = (tag: string) => ["Date,Narration,Debit,Credit", `31/02/2027,NEFT SYNTHETIC ${tag} ${U},,5151`, `28/02/2027,NEFT SYNTHETIC ${tag} ${U},,5252`].join("\n");
      const on = await importStatement({ bankAccountId: ids.bank, csv: csv("ON") });
      expect(on).toMatchObject({ success: true, data: { imported: 1, skipped: 1 } });
      // Switch off: the bank import is exactly as before (31/02 rolls into March).
      await setFlag(false);
      try {
        expect(await importBankCsv(ids.bank, csv("OFF"))).toMatchObject({ success: true, data: { imported: 2, skipped: 0 } });
      } finally {
        await setFlag(true);
      }
      const rolled = await prisma.finBankTxn.findFirstOrThrow({ where: { description: `NEFT SYNTHETIC OFF ${U}`, credit: 5151 } });
      expect(rolled.date.toISOString().slice(0, 10)).toBe("2027-03-03");
    },
    T,
  );

  it(
    "the Sales Head message is not lost when the outbox fails: it is marked asked only once it is queued",
    async () => {
      const head = await prisma.user.create({ data: { email: `finfix-head-${U}@test.local`, name: "Fin-fix head", role: "SALES_HEAD" } });
      ids.head = head.id;
      const E = nextWeekday(shiftDayKey(today, 360), 6);
      const inv = await eventInvoice(E);
      await runFinanceOpsTick(ist(shiftDayKey(E, -3), "10:30"), { liveTemplate: null });
      const item = await prisma.finChaseItem.findFirstOrThrow({ where: { entityId: inv.id, rule: "BALANCE_3", status: "OPEN" } });
      await prisma.finChaseItem.update({ where: { id: item.id }, data: { callCount: 2 } });
      const headMessages = () => prisma.hrOpsDelivery.count({ where: { userId: head.id, dedupeKey: { contains: "|sales-head|" }, entityId: item.id } });

      outbox.fail = true;
      try {
        await expect(runFinanceOpsTick(ist(shiftDayKey(E, -3), "11:00"), { liveTemplate: null })).rejects.toThrow(/outbox down/);
      } finally {
        outbox.fail = false;
      }
      expect((await prisma.finChaseItem.findUniqueOrThrow({ where: { id: item.id } })).salesHeadAskedAt).toBeNull();
      expect(await headMessages()).toBe(0);

      await runFinanceOpsTick(ist(shiftDayKey(E, -3), "11:30"), { liveTemplate: null });
      expect((await prisma.finChaseItem.findUniqueOrThrow({ where: { id: item.id } })).salesHeadAskedAt).not.toBeNull();
      expect(await headMessages()).toBeGreaterThanOrEqual(1);
      // Later ticks do not repeat it.
      const n = await headMessages();
      await runFinanceOpsTick(ist(shiftDayKey(E, -3), "12:00"), { liveTemplate: null });
      expect(await headMessages()).toBe(n);
    },
    T,
  );
});

describe("fix 2: switching finance-ops off and on restarts chasing from today", () => {
  it(
    "sets the chasing start to today and clears the reminder start on every off-to-on, not when already on",
    async () => {
      as(ids.md, "SUPER_ADMIN");
      await prisma.hrOpsSetting.update({ where: { key: SINCE_KEY }, data: { value: "2026-01-05" } });
      // Already on: nothing moves.
      expect((await setHrOpsFlag("finance_ops", true)).success).toBe(true);
      expect((await prisma.hrOpsSetting.findUniqueOrThrow({ where: { key: SINCE_KEY } })).value).toBe("2026-01-05");

      await prisma.hrOpsSetting.upsert({ where: { key: REMINDER_LIVE_SINCE_KEY }, create: { key: REMINDER_LIVE_SINCE_KEY, value: { at: "2026-01-05T05:00:00.000Z", template: TEMPLATE } }, update: { value: { at: "2026-01-05T05:00:00.000Z", template: TEMPLATE } } });
      expect((await setHrOpsFlag("finance_ops", false)).success).toBe(true);
      expect((await setHrOpsFlag("finance_ops", true)).success).toBe(true);
      expect((await prisma.hrOpsSetting.findUniqueOrThrow({ where: { key: SINCE_KEY } })).value).toBe(istDayKey(new Date()));
      expect(await prisma.hrOpsSetting.findUnique({ where: { key: REMINDER_LIVE_SINCE_KEY } })).toBeNull();
    },
    T,
  );
});
