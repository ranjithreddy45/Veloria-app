// finance-ops step 4 against a real Postgres: the forecast, corporate credit,
// closing an event and who may see money (spec docs/finance-ops/SPEC.md §8,
// tests 9, 11 and 12; test 10 is the pure scoring in five-numbers.test.ts).
// Time is passed in: the dates live in a far-future month so only this file's
// records fall inside it. Synthetic data only. *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => {} }));

import { prisma } from "@/lib/prisma";
import { installFinanceOpsGuards } from "@/lib/finance-ops/db-guards";
import { finActorFor } from "@/lib/finance-ops/server/actor";
import { canSeeMoney, forecastLines, dueFacts, loadFinEvents, loadMoney, loadMoneyDue } from "@/lib/finance-ops/server/money";
import { cashForecast } from "@/lib/finance-ops/forecast";
import { latestBankBalance } from "@/lib/finance-ops/server/payments";
import {
  addDuePayment,
  approveCorporateCredit,
  closeEvent,
  getMoneyAtAGlance,
  getMoneyDue,
  recordCorporateCredit,
  setMoneyTargets,
  setWarningLevel,
} from "./finance-ops-money.actions";
import { approvePayments } from "./finance-ops.actions";
import { getBankAccounts } from "./finance-bank.actions";
import { getBookings } from "./booking.actions";
import { recordPayment } from "./payment.actions";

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

// A month nobody else's records reach: 2040-01 … 2079-12, different per run.
const off = Math.floor(U / 1000) % 480;
const Y = 2040 + Math.floor(off / 12);
const M = String((off % 12) + 1).padStart(2, "0");
const MONTH = `${Y}-${M}`;
const day = (d: number) => `${MONTH}-${String(d).padStart(2, "0")}`;
const noonIst = (k: string) => new Date(`${k}T06:30:00Z`);
const NOW = noonIst(day(10));

const ids = { md: "", fin: "", sales: "", crm: "", contact: "", venueA: "", venueB: "" };
const as = (id: string, role: string) => {
  session.user = { id, role, name: `user-${id.slice(-4)}` };
};

let seq = 0;
async function invoice(opts: { steps: { amount: number; due: string }[]; paid?: number; bookingId?: string; venueQuote?: { venueId: string; eventDate: string } }) {
  seq += 1;
  const total = opts.steps.reduce((n, s) => n + s.amount, 0);
  const inv = await prisma.invoice.create({
    data: {
      invoiceNumber: `INV-M4-${U}-${seq}`,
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
    await prisma.payment.create({ data: { invoiceId: inv.id, amount: opts.paid, status: "COMPLETED", method: "UPI", paidAt: new Date(), transactionId: `M4-${U}-${seq}` } });
  }
  if (opts.venueQuote) {
    await prisma.salesQuotation.create({
      data: { quoteNumber: `VG-Q-M4-${U}-${seq}`, status: "CONVERTED", inputsJson: {}, venueId: opts.venueQuote.venueId, eventDate: noonIst(opts.venueQuote.eventDate), invoiceId: inv.id, createdById: ids.fin, occasion: "Synthetic party" },
    });
  }
  return inv;
}

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installFinanceOpsGuards(prisma);
  const mk = (tag: string, role: "SUPER_ADMIN" | "FINANCE" | "SALES_EXEC" | "CUSTOMER_RELATIONSHIP_MANAGER") =>
    prisma.user.create({ data: { email: `finops4-${tag}-${U}@test.local`, name: `Fin-ops4 ${tag}`, role } });
  const [md, fin, sales, crm] = await Promise.all([mk("md", "SUPER_ADMIN"), mk("fin", "FINANCE"), mk("sales", "SALES_EXEC"), mk("crm", "CUSTOMER_RELATIONSHIP_MANAGER")]);
  Object.assign(ids, { md: md.id, fin: fin.id, sales: sales.id, crm: crm.id });
  await prisma.hrOpsRoleGrant.createMany({ data: [{ userId: md.id, role: "CEO" }, { userId: fin.id, role: "FINANCE" }] });
  ids.contact = (await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Guest ${U}` } })).id;
  const [a, b] = await Promise.all([
    prisma.venue.create({ data: { name: `Synthetic Hall A ${U}`, capacity: 300, pricePerSlot: 100000 } }),
    prisma.venue.create({ data: { name: `Synthetic Hall B ${U}`, capacity: 300, pricePerSlot: 100000 } }),
  ]);
  ids.venueA = a.id;
  ids.venueB = b.id;
  await prisma.venueCrmAssignment.create({ data: { venueId: a.id, userId: crm.id } });
  await prisma.hrOpsFlag.upsert({ where: { key: "finance_ops" }, create: { key: "finance_ops", enabled: true }, update: { enabled: true } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: false } });
  // Leave no extra CEO behind: other files (grievance routing) count the CEOs.
  await prisma.hrOpsRoleGrant.updateMany({ where: { userId: { in: [ids.md, ids.fin] }, revokedAt: null }, data: { revokedAt: new Date() } });
  // The far-future "now" must not leave its month behind as the trial month.
  const trial = await prisma.hrOpsSetting.findUnique({ where: { key: "finops.trialMonth" } });
  if (typeof trial?.value === "string" && trial.value >= "2040") await prisma.hrOpsSetting.delete({ where: { key: "finops.trialMonth" } });
  await prisma.$disconnect();
});

describe("finance-ops step 4: test 11, the forecast matches its records", () => {
  it(
    "₹11.6L + ₹18.4L − ₹21.0L = ₹9.0L",
    async () => {
      // Bank: the latest imported statement line says ₹11.6L.
      const gl = await prisma.finAccount.create({ data: { code: `T4-${U}`, name: "Synthetic bank GL", type: "ASSET" } });
      const acct = await prisma.finBankAccount.create({ data: { name: "Synthetic current account", glAccountId: gl.id } });
      await prisma.finBankTxn.create({ data: { bankAccountId: acct.id, date: noonIst(day(9)), description: "Closing", credit: 0, debit: 0, runningBalance: 1_160_000, dedupeHash: `m4-${U}` } });

      // Coming in: an event with its advance paid, ₹10L due on the 20th and ₹8.4L on the 28th.
      const withAdvance = await invoice({ steps: [{ amount: 500_000, due: day(2) }, { amount: 1_000_000, due: day(20) }, { amount: 840_000, due: day(28) }], paid: 500_000 });
      // Left out: no advance yet; and money already overdue.
      const noAdvance = await invoice({ steps: [{ amount: 300_000, due: day(15) }] });
      const overdue = await invoice({ steps: [{ amount: 100_000, due: day(1) }, { amount: 80_000, due: day(5) }], paid: 100_000 });

      // Going out: salaries ₹9L, rent ₹2L, GST ₹4L and an approved vendor bill of ₹6L due on the 22nd.
      as(ids.fin, "FINANCE");
      const vendor = await prisma.vendor.create({ data: { name: `Synthetic Caterer ${U}`, category: "CATERING" } });
      const bill = await prisma.vendorBill.create({ data: { billNumber: `VB-M4-${U}`, vendorId: vendor.id, amount: 600_000, status: "APPROVED", approvedAt: new Date(), createdById: ids.fin } });
      const added = await Promise.all([
        addDuePayment({ kind: "SALARY", label: "Salaries", amount: 900_000, dueDate: day(25) }),
        addDuePayment({ kind: "RENT", label: "Rent", amount: 200_000, dueDate: day(15) }),
        addDuePayment({ kind: "TAX", label: "GST", amount: 400_000, dueDate: day(18) }),
        addDuePayment({ kind: "VENDOR_BILL", label: "Caterer bill", amount: 600_000, dueDate: day(22), billId: bill.id }),
      ]);
      expect(added.every((r) => r.success)).toBe(true);
      const dueIds = added.map((r) => (r.success ? r.data.id : ""));

      const bank = await latestBankBalance(prisma);
      expect(bank?.amount).toBe(1_160_000);

      const events = await loadFinEvents(prisma, NOW);
      const dues = await dueFacts(prisma, NOW);
      const lines = await forecastLines(prisma, NOW, events, dues);
      const myInvoices = new Set([withAdvance.id, noAdvance.id, overdue.id]);
      const myIns = lines.ins.filter((l) => myInvoices.has(l.id.split(":")[0]));
      const myOuts = lines.outs.filter((l) => dueIds.some((id) => l.id === `due:${id}`) || l.id === `bill:${bill.id}`);
      expect(myIns.map((l) => [l.key, l.amount])).toEqual([
        [day(20), 1_000_000],
        [day(28), 840_000],
      ]);
      expect(myOuts.map((l) => [l.key, l.amount]).sort()).toEqual(
        [
          [day(15), 200_000],
          [day(18), 400_000],
          [day(22), 600_000],
          [day(25), 900_000],
        ].sort(),
      );

      const f = cashForecast({ todayKey: day(10), endKey: day(28), bank: bank!.amount, ins: myIns, outs: myOuts, warningLevel: 500_000 });
      expect([f.bank, f.comingIn, f.goingOut, f.left]).toEqual([1_160_000, 1_840_000, 2_100_000, 900_000]);
      // 11.6 −2 (15th) −4 (18th) +10 (20th) −6 (22nd) −9 (25th) = 0.6 on the 25th, then +8.4 = 9.0
      expect(f.lowest).toEqual({ key: day(25), amount: 60_000 });
      expect(f.belowWarning).toBe(true);

      // The whole screen's forecast keeps the same identity over every record it read.
      const all = await loadMoney(NOW);
      expect(all.forecast.left).toBeCloseTo(all.forecast.bank! + all.forecast.comingIn - all.forecast.goingOut, 2);
      for (const l of [...myIns, ...myOuts]) expect([...all.forecast.ins, ...all.forecast.outs].some((x) => x.id === l.id && x.amount === l.amount)).toBe(true);
    },
    T,
  );
});

describe("finance-ops step 4: test 9, corporate credit", () => {
  it(
    "a corporate credit booking is not marked late before its credit date",
    async () => {
      const bk = await prisma.booking.create({
        data: { bookingNumber: `BK-M4-${U}`, eventName: "Synthetic offsite", eventType: "CORPORATE", status: "CONFIRMED", date: new Date(`${day(5)}T00:00:00Z`), timeSlot: "EVENING", guestCount: 80, totalAmount: 400_000, venueId: ids.venueA, contactId: ids.contact, createdById: ids.fin },
      });
      const inv = await invoice({ steps: [{ amount: 400_000, due: day(2) }], bookingId: bk.id });
      const key = `b:${bk.id}`;
      const outcome = async (now: Date, month = MONTH) => (await loadMoney(now, { month })).records.paid.find((r) => r.key === key)?.outcome;

      expect(await outcome(NOW)).toBe("late"); // no credit: due 3 days before

      const creditDay = `${Y + 1}-01-15`;
      as(ids.fin, "FINANCE");
      const rec = await recordCorporateCredit({ invoiceId: inv.id, poNumber: "PO-SYN-1", creditDate: creditDay });
      expect(rec).toMatchObject({ success: true, data: { approved: false } });
      expect(await outcome(NOW)).toBe("late"); // Finance alone cannot give credit

      const refused = await approveCorporateCredit({ id: rec.success ? rec.data.id : "" });
      expect(refused).toEqual({ success: false, error: "Only the MD approves corporate credit." });
      as(ids.md, "SUPER_ADMIN");
      expect((await approveCorporateCredit({ id: rec.success ? rec.data.id : "" })).success).toBe(true);

      expect(await outcome(NOW)).toBe("not-due");
      expect(await outcome(noonIst(creditDay))).toBe("not-due");
      expect(await outcome(noonIst(`${Y + 1}-01-16`))).toBe("late");
    },
    T,
  );
});

describe("finance-ops step 4: closing an event and the MD's settings", () => {
  it(
    "Finance closes a past event once with its final cost; only the MD edits targets and the warning level",
    async () => {
      // Closing uses the real clock, so this event is in the past.
      const inv = await invoice({ steps: [{ amount: 200_000, due: "2026-11-01" }], venueQuote: { venueId: ids.venueB, eventDate: "2026-11-03" } });
      const ev = (await loadFinEvents(prisma, NOW)).find((e) => e.invoiceIds.includes(inv.id))!;
      expect(ev.eventKey).toBe("2026-11-03");
      as(ids.fin, "FINANCE");
      expect(await closeEvent({ eventKey: ev.key })).toEqual({ success: true, data: { eventKey: ev.key } });
      expect((await closeEvent({ eventKey: ev.key })).success).toBe(false);
      const close = await prisma.finEventClose.findUniqueOrThrow({ where: { eventKey: ev.key } });
      expect(Number(close.billed)).toBe(200_000);
      expect(Number(close.vendorCost)).toBe(0); // hall only: no vendor cost is correct

      expect(await setWarningLevel({ amount: 300_000 })).toEqual({ success: false, error: "Only the MD sets the warning level." });
      expect((await setMoneyTargets({ paid3d: 100, matched: 100, onTime: 95, profit7d: 90, closeDay: 5 })).success).toBe(false);
      as(ids.md, "SUPER_ADMIN");
      expect(await setWarningLevel({ amount: 500_000 })).toEqual({ success: true, data: { amount: 500_000 } });
      expect((await setMoneyTargets({ paid3d: 100, matched: 100, onTime: 95, profit7d: 90, closeDay: 5 })).success).toBe(true);
    },
    T,
  );
});

describe("finance-ops step 4: test 12, who sees money", () => {
  it(
    "a sales user cannot open the bank balance, the forecast or payments",
    async () => {
      as(ids.sales, "SALES_EXEC");
      expect(canSeeMoney(await finActorFor(ids.sales, "SALES_EXEC", null))).toBe(false);
      expect(await getMoneyAtAGlance()).toEqual({ success: false, error: "Only the MD and Finance can see the bank balance, forecast and payments." });
      expect(await getBankAccounts()).toEqual([]);
      expect((await getMoneyDue()).success).toBe(false);
      expect(await approvePayments({ runId: "x", payoutIds: ["y"] })).toMatchObject({ success: false });
    },
    T,
  );

  it(
    "Finance and the MD can; a property lead sees money due on their own events only",
    async () => {
      as(ids.fin, "FINANCE");
      const fin = await getMoneyAtAGlance();
      expect(fin.success).toBe(true);
      as(ids.md, "SUPER_ADMIN");
      expect((await getMoneyAtAGlance()).success).toBe(true);

      const atA = await invoice({ steps: [{ amount: 150_000, due: day(25) }], venueQuote: { venueId: ids.venueA, eventDate: day(27) } });
      const atB = await invoice({ steps: [{ amount: 250_000, due: day(25) }], venueQuote: { venueId: ids.venueB, eventDate: day(27) } });
      as(ids.crm, "CUSTOMER_RELATIONSHIP_MANAGER");
      expect((await getMoneyAtAGlance()).success).toBe(false);
      const due = await getMoneyDue();
      expect(due.success).toBe(true);
      const invs = due.success ? due.data.events.map((e) => e.invoiceId) : [];
      expect(invs).toContain(atA.id);
      expect(invs).not.toContain(atB.id);
      expect(due.success && due.data.scope).toBe("own");
      // Straight through the loader too, with time passed in.
      const crmActor = await finActorFor(ids.crm, "CUSTOMER_RELATIONSHIP_MANAGER", null);
      const direct = await loadMoneyDue({ id: ids.crm, role: "CUSTOMER_RELATIONSHIP_MANAGER" }, crmActor, NOW);
      expect(direct?.events.every((e) => e.venueName.includes("Hall A"))).toBe(true);
    },
    T,
  );

  it(
    "existing booking and receipt features still work with the switch on",
    async () => {
      as(ids.sales, "SALES_EXEC");
      expect((await getBookings({ limit: 5 })).success).toBe(true);
      const inv = await invoice({ steps: [{ amount: 50_000, due: day(25) }] });
      as(ids.fin, "FINANCE");
      const r = await recordPayment({ invoiceId: inv.id, amount: 10_000, method: "CASH" });
      expect(r.success).toBe(true);
      expect(await prisma.payment.count({ where: { invoiceId: inv.id, status: "COMPLETED" } })).toBe(1);
    },
    T,
  );
});
