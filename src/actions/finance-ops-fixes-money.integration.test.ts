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
import { addDuePayment, approveCorporateCredit, linkDuePayout, markDuePaid, recordCorporateCredit } from "./finance-ops-money.actions";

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
