// finance-ops review fixes 6–11 (money.ts) against a real Postgres.
// Dates sit in a far-future month so only this file's records fall inside it.
// Fixtures that the step-2 locks would refuse (approved or paid payouts) are
// written while the finance_ops switch is off, when the locks are inert.
// Synthetic data only. *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => {} }));

import { prisma } from "@/lib/prisma";
import { installFinanceOpsGuards } from "@/lib/finance-ops/db-guards";
import { dueFacts, forecastLines, loadEventCosts, loadFinEvents, receiptFacts } from "@/lib/finance-ops/server/money";
import { bankToday } from "@/lib/finance-ops/server/bank-today";
import { countMatched } from "@/lib/finance-ops/five-numbers";
import { addDuePayment, approveCorporateCredit, closeEvent, linkDuePayout, markDuePaid, recordCorporateCredit } from "./finance-ops-money.actions";
import { setHrOpsFlag } from "./hr-ops-admin.actions";
import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";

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
const T = 60_000;

// 2080-01 … 2099-12, apart from the step-4 file's 2040–2079.
const off = Math.floor(U / 1000) % 240;
const Y = 2080 + Math.floor(off / 12);
const M = String((off % 12) + 1).padStart(2, "0");
const MONTH = `${Y}-${M}`;
const day = (d: number) => `${MONTH}-${String(d).padStart(2, "0")}`;
const noonIst = (k: string) => new Date(`${k}T06:30:00Z`);
const NOW = noonIst(day(10));

const ids = { md: "", fin: "", contact: "", venue: "", vendor: "" };
const as = (id: string, role: string) => {
  session.user = { id, role, name: `user-${id.slice(-4)}` };
};
const setSwitch = (enabled: boolean) => prisma.hrOpsFlag.upsert({ where: { key: "finance_ops" }, create: { key: "finance_ops", enabled }, update: { enabled } });
async function switchedOff<T>(fn: () => Promise<T>): Promise<T> {
  await setSwitch(false);
  try {
    return await fn();
  } finally {
    await setSwitch(true);
  }
}

let seq = 0;
async function invoice(opts: { steps: { amount: number; due: string }[]; paid?: number; bookingId?: string }) {
  seq += 1;
  const total = opts.steps.reduce((n, s) => n + s.amount, 0);
  const inv = await prisma.invoice.create({
    data: {
      invoiceNumber: `INV-FX-${U}-${seq}`,
      status: opts.paid ? "PARTIALLY_PAID" : "SENT",
      dueDate: noonIst(opts.steps[opts.steps.length - 1].due),
      subtotal: total,
      totalAmount: total,
      paidAmount: opts.paid ?? 0,
      balanceDue: total - (opts.paid ?? 0),
      cgstRate: 0,
      sgstRate: 0,
      contactId: ids.contact,
      createdById: ids.fin,
      bookingId: opts.bookingId ?? null,
      installments: { create: opts.steps.map((s, i) => ({ label: `Step ${i + 1}`, amount: s.amount, dueDate: noonIst(s.due), order: i })) },
    },
  });
  if (opts.paid) {
    await prisma.payment.create({ data: { invoiceId: inv.id, amount: opts.paid, status: "COMPLETED", method: "UPI", paidAt: noonIst(day(1)), transactionId: `FX-${U}-${seq}` } });
  }
  return inv;
}
async function booking(eventDay: string, total: number) {
  seq += 1;
  return prisma.booking.create({
    data: { bookingNumber: `BK-FX-${U}-${seq}`, eventName: "Synthetic party", eventType: "WEDDING", status: "CONFIRMED", date: new Date(`${eventDay}T00:00:00Z`), timeSlot: "EVENING", guestCount: 100, totalAmount: total, venueId: ids.venue, contactId: ids.contact, createdById: ids.fin },
  });
}
const vendor = (tag: string) => prisma.vendor.create({ data: { name: `Synthetic ${tag} ${U}`, category: "DECORATION" } });

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installFinanceOpsGuards(prisma);
  const [md, fin] = await Promise.all([
    prisma.user.create({ data: { email: `finfix-md-${U}@test.local`, name: "Fin-fix md", role: "SUPER_ADMIN" } }),
    prisma.user.create({ data: { email: `finfix-fin-${U}@test.local`, name: "Fin-fix finance", role: "FINANCE" } }),
  ]);
  Object.assign(ids, { md: md.id, fin: fin.id });
  await prisma.hrOpsRoleGrant.createMany({ data: [{ userId: md.id, role: "CEO" }, { userId: fin.id, role: "FINANCE" }] });
  ids.contact = (await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Guest ${U}` } })).id;
  ids.venue = (await prisma.venue.create({ data: { name: `Synthetic Hall FX ${U}`, capacity: 300, pricePerSlot: 100000 } })).id;
  ids.vendor = (await vendor("Florist")).id;
  await setSwitch(true);
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await setSwitch(false);
  // Other files count the CEOs (grievance routing).
  await prisma.hrOpsRoleGrant.updateMany({ where: { userId: { in: [ids.md, ids.fin] }, revokedAt: null }, data: { revokedAt: new Date() } });
  const trial = await prisma.hrOpsSetting.findUnique({ where: { key: "finops.trialMonth" } });
  if (typeof trial?.value === "string" && trial.value >= "2040") await prisma.hrOpsSetting.delete({ where: { key: "finops.trialMonth" } });
  await prisma.$disconnect();
});

describe("finance-ops fix 6: deposited cash is matched on the day its deposit was recorded", () => {
  it(
    "cash counts as matched from its DEPOSITED answer, and stays unmatched without one",
    async () => {
      const inv = await invoice({ steps: [{ amount: 90_000, due: day(20) }] });
      const [banked, kept] = await Promise.all([
        prisma.payment.create({ data: { invoiceId: inv.id, amount: 20_000, status: "COMPLETED", method: "CASH", paidAt: noonIst(day(5)) } }),
        prisma.payment.create({ data: { invoiceId: inv.id, amount: 15_000, status: "COMPLETED", method: "CASH", paidAt: noonIst(day(5)) } }),
      ]);
      await prisma.finReceiptExplanation.create({ data: { dayKey: day(6), kind: "CASH_NOT_BANKED", refId: banked.id, answer: "DEPOSITED", slipRef: "SLIP-SYN-1", byId: ids.fin, at: noonIst(day(6)) } });
      const facts = (await receiptFacts(prisma, MONTH)).filter((r) => r.invoiceId === inv.id);
      const by = new Map(facts.map((f) => [f.id, f.matchedKey]));
      expect(by.get(banked.id)).toBe(day(6));
      expect(by.get(kept.id)).toBeNull();
      const n2 = countMatched(facts, MONTH, day(10));
      expect(n2.rows.find((r) => r.id === banked.id)?.outcome).toBe("in-time");
      expect(n2.rows.find((r) => r.id === kept.id)?.outcome).not.toBe("in-time");
    },
    T,
  );
});

describe("finance-ops fix 7: approved corporate credit moves what is unpaid to the credit date", () => {
  it(
    "totals, overdue and the forecast use the credit date once the MD approves",
    async () => {
      const bk = await booking(day(5), 400_000);
      const inv = await invoice({ steps: [{ amount: 100_000, due: day(1) }, { amount: 300_000, due: day(3) }], paid: 100_000, bookingId: bk.id });
      const key = `b:${bk.id}`;
      const ev = async () => (await loadFinEvents(prisma, NOW)).find((e) => e.key === key)!;
      const insFor = async () => {
        const events = await loadFinEvents(prisma, NOW);
        const l = await forecastLines(prisma, NOW, events, []);
        return l.ins.filter((x) => x.id.startsWith(`${inv.id}:`)).map((x) => [x.key, x.amount]);
      };
      expect((await ev()).overdue).toBe(300_000);
      expect(await insFor()).toEqual([]); // overdue money is left out of the forecast

      as(ids.fin, "FINANCE");
      const rec = await recordCorporateCredit({ invoiceId: inv.id, poNumber: "PO-SYN-FX", creditDate: day(25) });
      expect(rec.success).toBe(true);
      // Pending credit counts nowhere.
      expect((await ev()).overdue).toBe(300_000);

      as(ids.md, "SUPER_ADMIN");
      expect((await approveCorporateCredit({ invoiceId: inv.id })).success).toBe(true);
      const e = await ev();
      expect(e.overdue).toBe(0);
      expect(e.due).toBe(300_000);
      expect(e.creditKey).toBe(day(25));
      expect(e.steps.filter((s) => s.unpaid > 0).map((s) => s.dueKey)).toEqual([day(25)]);
      // The paid step keeps its own day.
      expect(e.steps.find((s) => s.unpaid === 0)?.dueKey).toBe(day(1));
      expect(await insFor()).toEqual([[day(25), 300_000]]);
    },
    T,
  );
});

describe("finance-ops fix 8: event vendor cost counts each vendor's money once", () => {
  it(
    "the larger of the agreed rate and bills plus un-netted advances; commission once",
    async () => {
      const bk = await booking(day(4), 500_000);
      const inv = await invoice({ steps: [{ amount: 500_000, due: day(1) }], bookingId: bk.id });
      const quote = await prisma.salesQuotation.create({ data: { quoteNumber: `VG-Q-FX-${U}`, status: "CONVERTED", inputsJson: {}, venueId: ids.venue, eventDate: noonIst(day(4)), invoiceId: inv.id, createdById: ids.fin, occasion: "Synthetic party" } });
      const [decor, sound] = await Promise.all([vendor("Decor"), vendor("Sound")]);
      // Decor: agreed ₹1L, an approved advance of ₹40,000, no bill yet → ₹1L, not ₹1.4L.
      await prisma.bookingVendor.create({ data: { bookingId: bk.id, vendorId: decor.id, agreedRate: 100_000 } });
      // Sound: agreed ₹60,000; billed ₹70,000 from the quotation (no agreed-rate line) → ₹70,000, not ₹1.3L.
      await prisma.bookingVendor.create({ data: { bookingId: bk.id, vendorId: sound.id, agreedRate: 60_000 } });
      await prisma.vendorBill.create({ data: { billNumber: `VB-FX-S-${U}`, vendorId: sound.id, quotationId: quote.id, amount: 70_000, status: "APPROVED", approvedAt: NOW, createdById: ids.fin } });
      // Commission: an approved entry of ₹10,000 and the ₹10,000 payout made for it → ₹10,000.
      const rule = await prisma.commissionRule.create({ data: { name: `Synthetic rule ${U}`, percentage: 2 } });
      await prisma.commissionEntry.create({ data: { invoiceAmount: 500_000, commissionAmount: 10_000, status: "APPROVED", ruleId: rule.id, userId: ids.fin, bookingId: bk.id } });
      await switchedOff(() =>
        prisma.payout.createMany({
          data: [
            { type: "VENDOR_PAYMENT", isAdvance: true, status: "APPROVED", amount: 40_000, approvedAmount: 40_000, approvedAt: NOW, vendorId: decor.id, bookingId: bk.id, createdById: ids.fin, description: "Synthetic decor advance" },
            { type: "COMMISSION", status: "APPROVED", amount: 10_000, approvedAmount: 10_000, approvedAt: NOW, bookingId: bk.id, createdById: ids.fin, description: "Synthetic commission" },
          ],
        }),
      );
      const event = (await loadFinEvents(prisma, NOW)).find((e) => e.key === `b:${bk.id}`)!;
      expect(event.quoteIds).toContain(quote.id);
      const c = (await loadEventCosts(prisma, [event])).get(event.key)!;
      expect(c.vendor).toBe(170_000);
      expect(c.other).toBe(10_000);

      // A bill larger than the agreed rate plus the advance: bill + un-netted advance.
      await prisma.vendorBill.create({ data: { billNumber: `VB-FX-D-${U}`, vendorId: decor.id, bookingId: bk.id, amount: 90_000, status: "APPROVED", approvedAt: NOW, createdById: ids.fin } });
      const c2 = (await loadEventCosts(prisma, [event])).get(event.key)!;
      expect(c2.vendor).toBe(130_000 + 70_000); // decor ₹90,000 + ₹40,000 advance (not netted yet); sound ₹70,000
    },
    T,
  );
});

describe("finance-ops fix 9: an owner payout recorded as due is counted once, through its payout", () => {
  it(
    "Finance links it to the payout; the payout then carries it",
    async () => {
      as(ids.fin, "FINANCE");
      const added = await addDuePayment({ kind: "OWNER_PAYOUT", label: "Synthetic owner share", amount: 70_000, dueDate: day(15) });
      expect(added.success).toBe(true);
      const dueId = added.success ? added.data.id : "";
      const tax = await addDuePayment({ kind: "TAX", label: "Synthetic GST", amount: 5_000, dueDate: day(16) });
      const taxId = tax.success ? tax.data.id : "";
      const [payout, other] = await switchedOff(() =>
        Promise.all([
          prisma.payout.create({ data: { type: "OWNER_PAYOUT", status: "APPROVED", amount: 70_000, approvedAmount: 70_000, approvedAt: NOW, createdById: ids.fin, description: "Synthetic owner payout" } }),
          prisma.payout.create({ data: { type: "COMMISSION", amount: 1_000, createdById: ids.fin, description: "Synthetic commission" } }),
        ]),
      );
      const mine = async () => {
        const l = await forecastLines(prisma, NOW, [], await dueFacts(prisma, NOW));
        return l.outs.filter((x) => x.id === `due:${dueId}` || x.id === `payout:${payout.id}`).map((x) => x.id.split(":")[0]).sort();
      };
      expect(await mine()).toEqual(["due", "payout"]); // the double count this fixes

      as(ids.md, "SUPER_ADMIN");
      expect((await linkDuePayout({ id: dueId, payoutId: payout.id })).success).toBe(false); // Finance only
      as(ids.fin, "FINANCE");
      expect((await linkDuePayout({ id: taxId, payoutId: payout.id })).success).toBe(false); // owner payouts only
      expect((await linkDuePayout({ id: dueId, payoutId: other.id })).success).toBe(false); // an owner payout only
      expect((await linkDuePayout({ id: dueId, payoutId: payout.id })).success).toBe(true);
      expect(await mine()).toEqual(["payout"]);

      // A second payment cannot take the same payout; a linked one is not marked paid by hand.
      const again = await addDuePayment({ kind: "OWNER_PAYOUT", label: "Synthetic owner share again", amount: 70_000, dueDate: day(16) });
      expect((await linkDuePayout({ id: again.success ? again.data.id : "", payoutId: payout.id })).success).toBe(false);
      expect((await markDuePaid({ id: dueId })).success).toBe(false);

      // Paid: neither is going out any more, and the payment counts as paid on the payout's day.
      await switchedOff(() => prisma.payout.update({ where: { id: payout.id }, data: { status: "PAID", paidAt: noonIst(day(14)), paidOn: new Date(`${day(14)}T00:00:00Z`), paymentMode: "NEFT" } }));
      expect(await mine()).toEqual([]);
      expect((await dueFacts(prisma, NOW)).find((d) => d.id === dueId)?.paidKey).toBe(day(14));
    },
    T,
  );
});

describe("finance-ops fix 10: an approved advance is not subtracted again with the vendor's bill", () => {
  it(
    "the vendor's bills are reduced by its un-netted advances, once, never below zero",
    async () => {
      const v = await vendor("Caterer");
      const adv = await switchedOff(() =>
        prisma.payout.create({ data: { type: "VENDOR_PAYMENT", isAdvance: true, status: "APPROVED", amount: 25_000, approvedAmount: 25_000, approvedAt: NOW, vendorId: v.id, createdById: ids.fin, description: "Synthetic caterer advance" } }),
      );
      const [b1, b2] = await Promise.all([
        prisma.vendorBill.create({ data: { billNumber: `VB-FX-1-${U}`, vendorId: v.id, amount: 15_000, status: "APPROVED", approvedAt: NOW, dueDate: new Date(`${day(20)}T00:00:00Z`), createdById: ids.fin } }),
        prisma.vendorBill.create({ data: { billNumber: `VB-FX-2-${U}`, vendorId: v.id, amount: 30_000, status: "APPROVED", approvedAt: NOW, dueDate: new Date(`${day(22)}T00:00:00Z`), createdById: ids.fin } }),
      ]);
      const l = await forecastLines(prisma, NOW, [], await dueFacts(prisma, NOW));
      const out = new Map(l.outs.filter((x) => [`payout:${adv.id}`, `bill:${b1.id}`, `bill:${b2.id}`].includes(x.id)).map((x) => [x.id, x.amount]));
      expect(out.get(`payout:${adv.id}`)).toBe(25_000);
      expect(out.has(`bill:${b1.id}`)).toBe(false); // fully covered by the advance
      expect(out.get(`bill:${b2.id}`)).toBe(20_000); // the advance's last ₹10,000, used once
      expect([...out.values()].reduce((n, x) => n + x, 0)).toBe(45_000); // = the two bills
    },
    T,
  );
});

describe("finance-ops fix 11: the bank figure adds what moved after the statement date", () => {
  it(
    "receipts and payments after the statement count; cash not deposited and cash payouts do not",
    async () => {
      const gl = await prisma.finAccount.create({ data: { code: `FX-${U}`, name: "Synthetic bank GL", type: "ASSET" } });
      const acct = await prisma.finBankAccount.create({ data: { name: "Synthetic current account FX", glAccountId: gl.id } });
      const madeIds: { payments: string[]; payouts: string[]; dues: string[]; expl: string[] } = { payments: [], payouts: [], dues: [], expl: [] };
      try {
        await prisma.finBankTxn.create({ data: { bankAccountId: acct.id, date: new Date(`${day(9)}T00:00:00Z`), description: "Closing", credit: 0, debit: 0, runningBalance: 1_000_000, dedupeHash: `fx-${U}` } });
        const inv = await invoice({ steps: [{ amount: 500_000, due: day(28) }] });
        const pay = (amount: number, method: string, k: string) => prisma.payment.create({ data: { invoiceId: inv.id, amount, status: "COMPLETED", method: method as "UPI", paidAt: noonIst(k), transactionId: method === "CASH" ? null : `FX-B-${U}-${amount}` } });
        const sameDay = await pay(11_000, "UPI", day(9)); // in the statement already
        const upi = await pay(50_000, "UPI", day(10));
        const cashKept = await pay(30_000, "CASH", day(10)); // not deposited: not in the bank
        const cashBanked = await pay(20_000, "CASH", day(9)); // received before, deposited after the statement
        madeIds.payments.push(sameDay.id, upi.id, cashKept.id, cashBanked.id);
        const e = await prisma.finReceiptExplanation.create({ data: { dayKey: day(10), kind: "CASH_NOT_BANKED", refId: cashBanked.id, answer: "DEPOSITED", slipRef: "SLIP-SYN-2", byId: ids.fin, at: noonIst(day(10)) } });
        madeIds.expl.push(e.id);
        const [neft, cash] = await switchedOff(() =>
          Promise.all([
            prisma.payout.create({ data: { type: "VENDOR_PAYMENT", status: "PAID", amount: 15_000, paidOn: new Date(`${day(10)}T00:00:00Z`), paidAt: noonIst(day(10)), paymentMode: "NEFT", vendorId: ids.vendor, createdById: ids.fin, description: "Synthetic paid" } }),
            prisma.payout.create({ data: { type: "VENDOR_PAYMENT", status: "PAID", amount: 5_000, paidOn: new Date(`${day(10)}T00:00:00Z`), paidAt: noonIst(day(10)), paymentMode: "CASH", vendorId: ids.vendor, createdById: ids.fin, description: "Synthetic cash paid" } }),
          ]),
        );
        madeIds.payouts.push(neft.id, cash.id);
        const due = await prisma.finDuePayment.create({ data: { kind: "TAX", label: "Synthetic TDS", amount: 8_000, dueDate: new Date(`${day(10)}T00:00:00Z`), createdById: ids.fin, paidAt: noonIst(day(10)), paidById: ids.fin } });
        madeIds.dues.push(due.id);

        const b = await bankToday(prisma, NOW);
        expect(b?.asOfKey).toBe(day(9));
        expect(b?.statement).toBe(1_000_000);
        expect(b?.receivedSince).toBe(70_000);
        expect(b?.paidSince).toBe(23_000);
        expect(b?.amount).toBe(1_047_000);
        // On the statement's own day nothing is added.
        expect((await bankToday(prisma, noonIst(day(9))))?.amount).toBe(1_000_000);
      } finally {
        // The step-4 file reads the newest statement line: leave none behind.
        await prisma.finBankTxn.deleteMany({ where: { bankAccountId: acct.id } });
        await prisma.finBankAccount.delete({ where: { id: acct.id } });
        await prisma.finAccount.delete({ where: { id: gl.id } }).catch(() => {});
      }
    },
    T,
  );
});

// ------------------------------------------------------------
// Before the switch goes on (final review, 23 Dec 2026)
// ------------------------------------------------------------

describe("finance-ops before switch-on 1: money already in the statement is not counted again", () => {
  it(
    "receipts matched to, or sitting open in, the statement; late-marked payments; refunds",
    async () => {
      const gl = await prisma.finAccount.create({ data: { code: `PS-${U}`, name: "Synthetic bank GL PS", type: "ASSET" } });
      const acct = await prisma.finBankAccount.create({ data: { name: "Synthetic current account PS", glAccountId: gl.id } });
      const at = (k: string) => new Date(`${k}T00:00:00Z`);
      let line = 0;
      const credit = (k: string, amount: number, status: "MATCHED" | "UNMATCHED", bal: number | null = null) =>
        prisma.finBankTxn.create({ data: { bankAccountId: acct.id, date: at(k), description: "Synthetic credit", credit: amount, debit: 0, status, runningBalance: bal, dedupeHash: `ps-${U}-${(line += 1)}` } });
      try {
        const inv = await invoice({ steps: [{ amount: 5_000_000, due: day(28) }] });
        const pay = (amount: number, paidDay: string, extra: object = {}) =>
          prisma.payment.create({ data: { invoiceId: inv.id, amount, status: "COMPLETED", method: "BANK_TRANSFER", paidAt: noonIst(paidDay), transactionId: `PS-${U}-${amount}`, ...extra } });
        // A day nothing else in this file touches.
        const S = day(20); // the statement's last day
        const now = noonIst(day(21));
        const matchedLine = await credit(S, 500_000, "MATCHED", 1_000_000);
        await credit(day(19), 70_000, "UNMATCHED");
        const base = await bankToday(prisma, now);
        expect(base?.asOfKey).toBe(S);
        const got = async () => { const b = await bankToday(prisma, now); return [b!.receivedSince - base!.receivedSince, b!.paidSince - base!.paidSince]; };

        const matched = await pay(500_000, day(21)); // ₹5L in the statement, receipt recorded the next day
        await prisma.finReceiptMatch.create({ data: { paymentId: matched.id, bankTxnId: matchedLine.id, how: "CONFIRMED" } });
        expect(await got()).toEqual([0, 0]);
        await pay(70_000, day(21)); // its line is open, not matched yet
        expect(await got()).toEqual([0, 0]);
        await pay(70_000.01 + 0.99, day(21)); // ₹70,001: no line of that amount, so it is new money
        expect(await got()).toEqual([70_001, 0]);

        // Yesterday's ₹60,000 has its own open line; today's ₹60,000 is new money.
        await credit(day(18), 60_000, "UNMATCHED");
        await pay(60_000, day(18), { transactionId: `PS-${U}-60a` });
        await pay(60_000, day(21), { transactionId: `PS-${U}-60b` });
        expect(await got()).toEqual([130_001, 0]);

        // Rent left on the statement's day and was marked paid the day after: not taken off again.
        const rent = (bankPaidOn: Date | null) => prisma.finDuePayment.create({ data: { kind: "RENT", label: "Synthetic rent", amount: 200_000, dueDate: at(S), createdById: ids.fin, paidAt: now, paidById: ids.fin, bankPaidOn } });
        await rent(at(S));
        expect(await got()).toEqual([130_001, 0]);
        await rent(at(day(21)));
        expect(await got()).toEqual([130_001, 200_000]);

        // An old receipt refunded after the statement leaves the bank; one received and refunded since nets to nothing.
        await pay(40_000, day(12), { status: "REFUNDED", refundedAt: now });
        expect(await got()).toEqual([130_001, 240_000]);
        await pay(9_000, day(21), { status: "REFUNDED", refundedAt: now });
        expect(await got()).toEqual([139_001, 249_000]);

        // Confirmed by hand on the bank page, then the receipt was cancelled (its entry
        // reversed) and recorded again the next day: the same money, not new money.
        const confirmed = async (amount: number, paymentId: string) => {
          const e = await prisma.finJournalEntry.create({ data: { entryNo: `JE-PS-${U}-${amount}`, fy: "2080-81", date: at(S), status: "REVERSED", sourceModule: "RECEIVABLE", sourceRefId: paymentId } });
          const l = await credit(S, amount, "MATCHED");
          await prisma.finBankTxn.update({ where: { id: l.id }, data: { status: "RECONCILED", matchedEntryId: e.id } });
        };
        const wrong = await pay(110_000, S, { status: "CANCELLED", transactionId: `PS-${U}-w` });
        await confirmed(110_000, wrong.id);
        await pay(110_000, day(21), { transactionId: `PS-${U}-w2` });
        expect(await got()).toEqual([139_001, 249_000]);
        // Confirmed by hand, then refunded: only the refund moves the balance.
        const back = await pay(120_000, day(21), { status: "REFUNDED", refundedAt: now });
        await confirmed(120_000, back.id);
        expect(await got()).toEqual([139_001, 369_000]);

        // ₹50,000 cash deposited and in the statement; a new ₹50,000 UPI receipt is new money.
        const cash = await pay(50_000, day(18), { method: "CASH", transactionId: null });
        const slip = await prisma.finReceiptExplanation.create({ data: { dayKey: day(19), kind: "CASH_NOT_BANKED", refId: cash.id, answer: "DEPOSITED", slipRef: "SLIP-SYN-PS", byId: ids.fin, at: noonIst(day(19)) } });
        await credit(day(19), 50_000, "UNMATCHED");
        await pay(50_000, day(21), { method: "UPI", transactionId: `PS-${U}-50u` });
        expect(await got()).toEqual([189_001, 369_000]);
        await prisma.finReceiptExplanation.deleteMany({ where: { id: slip.id } });
      } finally {
        await prisma.finDuePayment.deleteMany({ where: { label: "Synthetic rent" } });
        await prisma.finReceiptMatch.deleteMany({ where: { how: "CONFIRMED", bankTxnId: { in: (await prisma.finBankTxn.findMany({ where: { bankAccountId: acct.id }, select: { id: true } })).map((t) => t.id) } } });
        await prisma.finBankTxn.deleteMany({ where: { bankAccountId: acct.id } });
        await prisma.finBankAccount.delete({ where: { id: acct.id } });
        await prisma.finAccount.delete({ where: { id: gl.id } }).catch(() => {});
      }
    },
    T,
  );

  it(
    "Finance says which day it left the bank; the day it was marked stays today",
    async () => {
      as(ids.fin, "FINANCE");
      const today = istDayKey(new Date());
      const mk = async () => { const r = await addDuePayment({ kind: "RENT", label: "Synthetic hall rent", amount: 1_000, dueDate: today }); return r.success ? r.data.id : ""; };
      const id = await mk();
      expect((await markDuePaid({ id, bankDay: shiftDayKey(today, 1) })).success).toBe(false);
      expect((await markDuePaid({ id, bankDay: shiftDayKey(today, -61) })).success).toBe(false);
      expect((await markDuePaid({ id, bankDay: "2026-02-31" })).success).toBe(false);
      expect(await markDuePaid({ id, bankDay: shiftDayKey(today, -3) })).toEqual({ success: true, data: { paidKey: today } });
      const row = await prisma.finDuePayment.findUniqueOrThrow({ where: { id } });
      expect(istDayKey(row.paidAt!)).toBe(today);
      expect(row.bankPaidOn?.toISOString().slice(0, 10)).toBe(shiftDayKey(today, -3));
      const plain = await mk();
      await markDuePaid({ id: plain });
      expect((await prisma.finDuePayment.findUniqueOrThrow({ where: { id: plain } })).bankPaidOn?.toISOString().slice(0, 10)).toBe(today);
    },
    T,
  );
});

describe("finance-ops before switch-on 2: an owner payment links only to a payout that can pay it", () => {
  it(
    "different amounts and payouts paid earlier are refused",
    async () => {
      as(ids.fin, "FINANCE");
      const added = await addDuePayment({ kind: "OWNER_PAYOUT", label: "Synthetic big owner share", amount: 800_000, dueDate: day(15) });
      const dueId = added.success ? added.data.id : "";
      const old = new Date(Date.now() - 30 * 86_400_000);
      const mk = (amount: number, data: object) => prisma.payout.create({ data: { type: "OWNER_PAYOUT", amount, createdById: ids.fin, description: "Synthetic owner link", ...data } });
      const [small, lastMonth, right] = await switchedOff(() =>
        Promise.all([
          mk(1_000, { status: "PAID", paidAt: old, paymentMode: "NEFT" }),
          mk(800_000, { status: "PAID", paidAt: old, paidOn: new Date(`${istDayKey(old)}T00:00:00Z`), paymentMode: "NEFT" }),
          mk(800_000, { status: "PENDING" }),
        ]),
      );
      expect(await linkDuePayout({ id: dueId, payoutId: small.id })).toMatchObject({ success: false, error: expect.stringMatching(/different amounts/) });
      expect(await linkDuePayout({ id: dueId, payoutId: lastMonth.id })).toMatchObject({ success: false, error: expect.stringMatching(/before this payment was recorded/) });
      expect((await linkDuePayout({ id: dueId, payoutId: right.id })).success).toBe(true);
    },
    T,
  );
});

describe("finance-ops before switch-on 3: a separate bill beside an agreed rate", () => {
  it(
    "is asked about before the event closes, and both are counted when separate",
    async () => {
      const past = shiftDayKey(istDayKey(new Date()), -3);
      const bk = await booking(past, 300_000);
      await invoice({ steps: [{ amount: 300_000, due: past }], bookingId: bk.id });
      const [v, w] = await Promise.all([vendor("Lights"), vendor("Stage")]);
      const bv = (vendorId: string, agreedRate: number) => prisma.bookingVendor.create({ data: { bookingId: bk.id, vendorId, agreedRate } });
      const bill = (vendorId: string, amount: number, bookingVendorId: string | null, n: string) =>
        prisma.vendorBill.create({ data: { billNumber: `VB-PS-${n}-${U}`, vendorId, bookingId: bk.id, bookingVendorId, amount, status: "APPROVED", approvedAt: new Date(), createdById: ids.fin } });
      // Lights: ₹50,000 agreed, not billed, and a ₹30,000 bill that names no line.
      await bv(v.id, 50_000);
      await bill(v.id, 30_000, null, "L");
      // Stage: billed on its own line for more than agreed. Nothing unclear: 45,000.
      const stageA = await prisma.bookingVendor.create({ data: { bookingId: bk.id, vendorId: w.id, agreedRate: 30_000 } });
      await bill(w.id, 45_000, stageA.id, "S");
      // Sound: ₹1L agreed, ₹90,000 billed on that line, ₹40,000 advance not netted: 90,000 + 40,000.
      const snd = await vendor("Sound PS");
      const sndLine = await bv(snd.id, 100_000);
      await bill(snd.id, 90_000, sndLine.id, "N");
      await switchedOff(() => prisma.payout.create({ data: { type: "VENDOR_PAYMENT", isAdvance: true, status: "APPROVED", amount: 40_000, approvedAmount: 40_000, approvedAt: new Date(), vendorId: snd.id, bookingId: bk.id, createdById: ids.fin, description: "Synthetic sound advance" } }));
      const key = `b:${bk.id}`;
      const cost = async (sep?: Set<string>) => {
        const e = (await loadFinEvents(prisma, new Date())).find((x) => x.key === key)!;
        return (await loadEventCosts(prisma, [e], sep)).get(key)!;
      };
      const c = await cost();
      expect(c.vendor).toBe(50_000 + 45_000 + 130_000);
      expect(c.unclear).toEqual([{ vendorId: v.id, vendorName: v.name, agreed: 50_000, billed: 30_000 }]);

      as(ids.fin, "FINANCE");
      expect(await closeEvent({ eventKey: key })).toMatchObject({ success: false, error: expect.stringContaining(v.name) });
      expect(await prisma.finEventClose.count({ where: { eventKey: key } })).toBe(0);
      expect((await closeEvent({ eventKey: key, services: { [v.id]: "SEPARATE" } })).success).toBe(true);
      expect(Number((await prisma.finEventClose.findUniqueOrThrow({ where: { eventKey: key } })).vendorCost)).toBe(80_000 + 45_000 + 130_000);
    },
    T,
  );
});

describe("finance-ops before switch-on 4: a receipt cancelled while the switch was off", () => {
  it(
    "gives its bank line back when the switch goes on; live matches and hand-reconciled lines stay",
    async () => {
      const gl = await prisma.finAccount.create({ data: { code: `PF-${U}`, name: "Synthetic bank GL PF", type: "ASSET" } });
      const acct = await prisma.finBankAccount.create({ data: { name: "Synthetic current account PF", glAccountId: gl.id } });
      let n = 0;
      const line = (status: "MATCHED" | "RECONCILED", matchedEntryId: string | null = null) =>
        prisma.finBankTxn.create({ data: { bankAccountId: acct.id, date: new Date("2025-01-10T00:00:00Z"), description: "Synthetic", credit: 1_000, debit: 0, status, matchedEntryId, dedupeHash: `pf-${U}-${(n += 1)}` } });
      try {
        const inv = await invoice({ steps: [{ amount: 100_000, due: day(28) }] });
        const pay = (status: "COMPLETED" | "CANCELLED" | "REFUNDED") => prisma.payment.create({ data: { invoiceId: inv.id, amount: 1_000, status, method: "UPI", paidAt: noonIst(day(2)) } });
        const [ended, live, byPage, hand] = [await pay("CANCELLED"), await pay("COMPLETED"), await pay("REFUNDED"), await pay("CANCELLED")];
        // Matched on the bank page: the line points to the receipt's (now reversed) ledger entry.
        const entry = await prisma.finJournalEntry.create({ data: { entryNo: `JE-PF-${U}`, fy: "2080-81", date: noonIst(day(2)), narration: "Synthetic", status: "REVERSED", sourceModule: "RECEIVABLE", sourceRefId: byPage.id } });
        const [l1, l2, l3, l4] = [await line("MATCHED"), await line("MATCHED"), await line("MATCHED", entry.id), await line("RECONCILED")];
        // A cancelled receipt's old match points to a line that now belongs to a live receipt.
        const stale = await pay("CANCELLED");
        const liveEntry = await prisma.finJournalEntry.create({ data: { entryNo: `JE-PF2-${U}`, fy: "2080-81", date: noonIst(day(2)), status: "POSTED", sourceModule: "RECEIVABLE", sourceRefId: (await pay("COMPLETED")).id } });
        const l5 = await line("MATCHED", liveEntry.id);
        await prisma.finReceiptMatch.create({ data: { paymentId: stale.id, bankTxnId: l5.id, how: "CONFIRMED" } });
        await prisma.finReceiptMatch.createMany({ data: [{ paymentId: ended.id, bankTxnId: l1.id, how: "CONFIRMED" }, { paymentId: live.id, bankTxnId: l2.id, how: "CONFIRMED" }, { paymentId: hand.id, bankTxnId: l4.id, how: "CONFIRMED" }] });
        await setSwitch(false);
        as(ids.md, "SUPER_ADMIN");
        expect((await setHrOpsFlag("finance_ops", true)).success).toBe(true);
        const status = async (id: string) => { const t = await prisma.finBankTxn.findUniqueOrThrow({ where: { id } }); return [t.status, t.matchedEntryId]; };
        expect(await status(l1.id)).toEqual(["UNMATCHED", null]);
        expect(await status(l2.id)).toEqual(["MATCHED", null]);
        expect(await status(l3.id)).toEqual(["UNMATCHED", null]);
        expect((await status(l4.id))[0]).toBe("RECONCILED");
        expect(await status(l5.id)).toEqual(["MATCHED", liveEntry.id]);
        expect(await prisma.finReceiptMatch.count({ where: { paymentId: stale.id } })).toBe(0);
        const left = await prisma.finReceiptMatch.findMany({ where: { paymentId: { in: [ended.id, live.id, hand.id] } }, select: { paymentId: true } });
        expect(left.map((m) => m.paymentId)).toEqual([live.id]);
        expect(await prisma.hrOpsAuditEvent.count({ where: { action: "ENDED_MATCHES_RELEASED", actorId: ids.md } })).toBe(1);
      } finally {
        await setSwitch(true);
        await prisma.finReceiptMatch.deleteMany({ where: { bankTxnId: { in: (await prisma.finBankTxn.findMany({ where: { bankAccountId: acct.id }, select: { id: true } })).map((t) => t.id) } } });
        await prisma.finBankTxn.deleteMany({ where: { bankAccountId: acct.id } });
        await prisma.finBankAccount.delete({ where: { id: acct.id } });
        await prisma.finAccount.delete({ where: { id: gl.id } }).catch(() => {});
      }
    },
    T,
  );
});
