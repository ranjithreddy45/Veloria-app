// finance-ops step 2 against a real Postgres, through the server actions and
// straight at the database (the guards must hold however the row is changed).
// Spec docs/finance-ops/SPEC.md §8 tests 1–4, plus the receipt lock.
// Synthetic data only. *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => {} }));

import { prisma } from "@/lib/prisma";
import { installFinanceOpsGuards, isFinGuardError } from "@/lib/finance-ops/db-guards";
import { addToRun, addVendorBankAccount, approvePayments, approveVendorBankAccount, confirmVendorWork, recordBankAccountCall } from "./finance-ops.actions";
import { approvePayout, markPayoutPaid } from "./payout.actions";
import { recordVendorPayment } from "./vendor-payments.actions";
import { grantHrOpsRole, setHrOpsFlag } from "./hr-ops-admin.actions";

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

const ids = { md: "", fin: "", ops: "", ops2: "", mgmt: "", vendor: "", vendor2: "", vendor3: "", contact: "", invoice: "", venue: "" };
const as = (id: string, role = "STAFF") => {
  session.user = { id, role, name: `user-${id.slice(-4)}` };
};

async function guardRefuses(p: Promise<unknown>, msg: RegExp) {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e, "the database should have refused").toBeTruthy();
  expect(isFinGuardError(e)).toBe(true);
  expect(String((e as Error).message)).toMatch(msg);
}

let seq = 0;
/** An approved bill with an approved order (booking-vendor agreed rate) and a pending payout against it. */
async function provedPayment(opts: { amount?: number; vendorId?: string; confirm?: boolean; createdById?: string } = {}) {
  const amount = opts.amount ?? 62000;
  const vendorId = opts.vendorId ?? ids.vendor;
  seq += 1;
  const bk = await prisma.booking.create({
    data: { bookingNumber: `BK-FT-${U}-${seq}`, eventName: "Synthetic event", eventType: "WEDDING", date: new Date(Date.UTC(2027, 1, 1 + seq)), timeSlot: "EVENING", guestCount: 200, totalAmount: 500000, venueId: ids.venue, contactId: ids.contact, createdById: ids.fin },
  });
  const bv = await prisma.bookingVendor.create({ data: { vendorId, agreedRate: amount, bookingId: bk.id } });
  const bill = await prisma.vendorBill.create({
    data: { billNumber: `VB-T-${U}-${seq}`, vendorId, amount, status: "APPROVED", createdById: ids.fin, bookingVendorId: bv.id, eventName: "Synthetic event" },
  });
  if (opts.confirm !== false) await prisma.finWorkConfirmation.create({ data: { billId: bill.id, confirmedById: ids.ops } });
  const payout = await prisma.payout.create({ data: { type: "VENDOR_PAYMENT", amount, vendorId, billId: bill.id, createdById: opts.createdById ?? ids.fin, description: `Synthetic payment ${seq}` } });
  return { payout, bill };
}


beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installFinanceOpsGuards(prisma);
  const mk = (tag: string, role: "SUPER_ADMIN" | "FINANCE" | "STAFF") => prisma.user.create({ data: { email: `finops-${tag}-${U}@test.local`, name: `Fin-ops ${tag}`, role } });
  const [md, fin, ops, ops2] = await Promise.all([mk("md", "SUPER_ADMIN"), mk("fin", "FINANCE"), mk("ops", "STAFF"), mk("ops2", "STAFF")]);
  Object.assign(ids, { md: md.id, fin: fin.id, ops: ops.id, ops2: ops2.id });
  ids.mgmt = (await mk("mgmt", "STAFF")).id;
  await prisma.hrOpsRoleGrant.createMany({
    data: [
      { userId: md.id, role: "CEO" },
      { userId: fin.id, role: "FINANCE" },
      { userId: ops.id, role: "EVENT_OPERATIONS" },
      { userId: ops2.id, role: "EVENT_OPERATIONS" },
      { userId: ids.mgmt, role: "MANAGEMENT" },
    ],
  });
  const [v1, v2] = await Promise.all([
    prisma.vendor.create({ data: { name: `Synthetic Decor ${U}`, category: "DECORATION", phone: `90000${String(U).slice(-5)}` } }),
    prisma.vendor.create({ data: { name: `Synthetic Sound ${U}`, category: "DECORATION", phone: `91111${String(U).slice(-5)}` } }),
  ]);
  ids.vendor = v1.id;
  ids.vendor2 = v2.id;
  ids.vendor3 = (await prisma.vendor.create({ data: { name: `Synthetic Lights ${U}`, category: "DECORATION", phone: `92222${String(U).slice(-5)}` } })).id;
  // Approved bank accounts for both vendors (made before the switch goes on).
  for (const v of [v1, v2, { id: ids.vendor3 }]) {
    await prisma.finVendorBankAccount.create({ data: { vendorId: v.id, holderName: "Synthetic Holder", accountNo: "123456789012", ifsc: "SBIN0001234", status: "ACTIVE", createdById: fin.id, approvedById: md.id, approvedAt: new Date() } });
  }
  // A booking for the booking-vendor order lines.
  const contact = await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Guest ${U}` } });
  ids.contact = contact.id;
  ids.venue = (await prisma.venue.create({ data: { name: `Synthetic Hall ${U}`, capacity: 300, pricePerSlot: 100000 } })).id;
  ids.invoice = (
    await prisma.invoice.create({
      data: { invoiceNumber: `INV-FT-${U}`, dueDate: new Date(), subtotal: 100000, totalAmount: 100000, balanceDue: 100000, contactId: contact.id, createdById: fin.id },
    })
  ).id;
  await prisma.hrOpsFlag.upsert({ where: { key: "finance_ops" }, create: { key: "finance_ops", enabled: true }, update: { enabled: true } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  // Switch off first: the guards then let the clean-up through.
  await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: false } });
  // Other suites share this database and count CEO / Management grants
  // (grievance routing): leave none of ours active.
  await prisma.hrOpsRoleGrant.updateMany({ where: { userId: { in: [ids.md, ids.fin, ids.ops, ids.ops2, ids.mgmt] }, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.$disconnect();
});

describe("finance-ops: test 1, Finance cannot approve a payment (page, link or API)", () => {
  it(
    "the old Payouts approve button refuses everyone while the switch is on",
    async () => {
      const { payout } = await provedPayment();
      as(ids.fin, "FINANCE");
      const r = await approvePayout(payout.id);
      expect(r).toMatchObject({ success: false });
      expect((await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } })).status).toBe("PENDING");
    },
    T,
  );

  it(
    "the Approve payments action refuses Finance, and the MD on a payment the MD prepared",
    async () => {
      const { payout } = await provedPayment();
      as(ids.fin, "FINANCE");
      const added = await addToRun({ payoutIds: [payout.id] });
      expect(added.success).toBe(true);
      const runId = added.success ? added.data.runId : "";
      expect(await approvePayments({ runId, payoutIds: [payout.id] })).toEqual({ success: false, error: "Only the MD approves payments." });

      const mine = await provedPayment({ createdById: ids.md });
      as(ids.fin, "FINANCE");
      const run2 = await addToRun({ payoutIds: [mine.payout.id] });
      expect(run2.success).toBe(true);
      as(ids.md, "SUPER_ADMIN");
      const r = await approvePayments({ runId: run2.success ? run2.data.runId : "", payoutIds: [mine.payout.id] });
      expect(r.success).toBe(false);
      expect(!r.success && r.error).toMatch(/prepared this payment/);
    },
    T,
  );

  it(
    "the database refuses an approval by anyone but the MD, however it is sent",
    async () => {
      const { payout } = await provedPayment();
      await guardRefuses(prisma.payout.update({ where: { id: payout.id }, data: { status: "APPROVED", approvedById: ids.fin } }), /Only the MD/);
      await guardRefuses(prisma.$executeRawUnsafe(`UPDATE "Payout" SET status = 'APPROVED', "approvedById" = $1 WHERE id = $2`, ids.fin, payout.id), /Only the MD/);
      await guardRefuses(prisma.payout.create({ data: { type: "VENDOR_PAYMENT", amount: 1000, vendorId: ids.vendor, status: "PAID", createdById: ids.fin } }), /starts unapproved/);
      await guardRefuses(prisma.payout.update({ where: { id: payout.id }, data: { status: "PAID" } }), /Only a payment the MD approved/);
      as(ids.fin, "FINANCE");
      const one = await recordVendorPayment({ billId: "x", amount: "1000", paidOn: "2026-12-22", paymentMode: "UPI" } as never);
      expect(one.success).toBe(false);
    },
    T,
  );

  it(
    "the MD approves a proved payment; the amount is fixed; Finance then marks it paid",
    async () => {
      const { payout } = await provedPayment({ amount: 18000 });
      as(ids.fin, "FINANCE");
      const added = await addToRun({ payoutIds: [payout.id] });
      as(ids.md, "SUPER_ADMIN");
      const r = await approvePayments({ runId: added.success ? added.data.runId : "", payoutIds: [payout.id] });
      expect(r).toEqual({ success: true, data: { approved: 1, total: 18000 } });
      const after = await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } });
      expect(after).toMatchObject({ status: "APPROVED", approvedById: ids.md });
      expect(Number(after.approvedAmount)).toBe(18000);
      expect(after.bankAccountId).toBeTruthy();
      as(ids.fin, "FINANCE");
      const paid = await markPayoutPaid(payout.id);
      expect(paid.success).toBe(true);
      expect((await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } })).status).toBe("PAID");
      // and a paid payment is final
      await guardRefuses(prisma.payout.update({ where: { id: payout.id }, data: { amount: 1 } }), /paid payment cannot be changed/);
    },
    T,
  );
});

describe("finance-ops: test 2, no order, bill or proof means no run", () => {
  it(
    "refuses a payment with no bill, an unapproved bill, no order, or no work confirmation",
    async () => {
      as(ids.fin, "FINANCE");
      const noBill = await prisma.payout.create({ data: { type: "VENDOR_PAYMENT", amount: 5000, vendorId: ids.vendor, createdById: ids.fin } });
      expect(await addToRun({ payoutIds: [noBill.id] })).toMatchObject({ success: false, error: expect.stringMatching(/No bill/) });

      const noWork = await provedPayment({ confirm: false });
      expect(await addToRun({ payoutIds: [noWork.payout.id] })).toMatchObject({ success: false, error: expect.stringMatching(/Nobody confirmed the work/) });

      const draft = await provedPayment();
      // The guard on FinWorkConfirmation forbids changes, so make a second bill that is DRAFT.
      const draftBill = await prisma.vendorBill.create({ data: { billNumber: `VB-D-${U}`, vendorId: ids.vendor, amount: 9000, status: "DRAFT", createdById: ids.fin } });
      const onDraft = await prisma.payout.create({ data: { type: "VENDOR_PAYMENT", amount: 9000, vendorId: ids.vendor, billId: draftBill.id, createdById: ids.fin } });
      expect(await addToRun({ payoutIds: [onDraft.id] })).toMatchObject({ success: false, error: expect.stringMatching(/not approved/) });
      expect(draft.payout.id).toBeTruthy();

      const noOrder = await prisma.vendorBill.create({ data: { billNumber: `VB-N-${U}`, vendorId: ids.vendor, amount: 7000, status: "APPROVED", createdById: ids.fin } });
      await prisma.finWorkConfirmation.create({ data: { billId: noOrder.id, confirmedById: ids.ops } });
      const onNoOrder = await prisma.payout.create({ data: { type: "VENDOR_PAYMENT", amount: 7000, vendorId: ids.vendor, billId: noOrder.id, createdById: ids.fin } });
      expect(await addToRun({ payoutIds: [onNoOrder.id] })).toMatchObject({ success: false, error: expect.stringMatching(/No approved order/) });

      const overBill = await provedPayment({ amount: 10000 });
      await prisma.payout.update({ where: { id: overBill.payout.id }, data: { amount: 12000 } });
      expect(await addToRun({ payoutIds: [overBill.payout.id] })).toMatchObject({ success: false, error: expect.stringMatching(/Pays more than the bill/) });
    },
    T,
  );

  it(
    "the database refuses a run without proof even when the app is bypassed",
    async () => {
      const run = await prisma.finPaymentRun.create({ data: { runDate: new Date("2026-12-24T00:00:00Z"), preparedById: ids.fin } });
      const noWork = await provedPayment({ confirm: false });
      await guardRefuses(prisma.payout.update({ where: { id: noWork.payout.id }, data: { runId: run.id } }), /confirmed the work/);
      const noBill = await prisma.payout.create({ data: { type: "VENDOR_PAYMENT", amount: 3000, vendorId: ids.vendor, createdById: ids.fin } });
      await guardRefuses(prisma.payout.update({ where: { id: noBill.id }, data: { runId: run.id } }), /approved bill/);
    },
    T,
  );

  it(
    "the person who confirms the work cannot prepare the payment or have entered the bill",
    async () => {
      // ops entered this bill: ops cannot confirm it
      const bill = await prisma.vendorBill.create({ data: { billNumber: `VB-O-${U}`, vendorId: ids.vendor, amount: 4000, status: "APPROVED", createdById: ids.ops } });
      as(ids.ops, "STAFF");
      expect(await confirmVendorWork({ billId: bill.id })).toMatchObject({ success: false, error: expect.stringMatching(/You entered this bill/) });
      as(ids.ops2, "STAFF");
      expect(await confirmVendorWork({ billId: bill.id })).toEqual({ success: true, data: null });
      // Finance cannot confirm work at all
      as(ids.fin, "FINANCE");
      expect(await confirmVendorWork({ billId: bill.id })).toMatchObject({ success: false });
      // and a confirmation is never changed or removed
      await guardRefuses(prisma.finWorkConfirmation.deleteMany({ where: { billId: bill.id } }), /never changed or removed/);
    },
    T,
  );
});

describe("finance-ops: test 3, a changed bank account holds the vendor's payments", () => {
  it(
    "holds pending and approved-but-unpaid payments until the call is recorded and the MD approves",
    async () => {
      const pend = await provedPayment({ vendorId: ids.vendor2, amount: 20000 });
      const appr = await provedPayment({ vendorId: ids.vendor2, amount: 27000 });
      as(ids.fin, "FINANCE");
      const run = await addToRun({ payoutIds: [appr.payout.id] });
      as(ids.md, "SUPER_ADMIN");
      expect((await approvePayments({ runId: run.success ? run.data.runId : "", payoutIds: [appr.payout.id] })).success).toBe(true);

      as(ids.fin, "FINANCE");
      const added = await addVendorBankAccount({ vendorId: ids.vendor2, holderName: "Synthetic New Holder", accountNo: "999988887777", ifsc: "HDFC0001234" });
      expect(added).toMatchObject({ success: true, data: { held: 2 } });

      const [p1, p2] = await Promise.all([pend.payout.id, appr.payout.id].map((id) => prisma.payout.findUniqueOrThrow({ where: { id } })));
      expect(p1.holdReason).toBe("BANK_CHANGED");
      expect(p2).toMatchObject({ status: "APPROVED", holdReason: "BANK_CHANGED" });

      // the approved one cannot be paid now, through the page or the database
      expect(await markPayoutPaid(appr.payout.id)).toMatchObject({ success: false, error: expect.stringMatching(/held/) });
      await guardRefuses(prisma.payout.update({ where: { id: appr.payout.id }, data: { status: "PAID" } }), /held by the system/);
      // nor can the hold be lifted while the account waits
      await guardRefuses(prisma.payout.update({ where: { id: appr.payout.id }, data: { holdReason: null } }), /not approved yet/);

      const accId = added.success ? added.data.id : "";
      // the MD cannot approve before the call is recorded
      as(ids.md, "SUPER_ADMIN");
      expect(await approveVendorBankAccount({ accountId: accId })).toMatchObject({ success: false, error: expect.stringMatching(/Record the call/) });
      await guardRefuses(prisma.finVendorBankAccount.update({ where: { id: accId }, data: { status: "ACTIVE", approvedById: ids.md } }), /Record the call/);
      // account details are never edited
      await guardRefuses(prisma.finVendorBankAccount.update({ where: { id: accId }, data: { accountNo: "111122223333" } }), /never edited/);

      as(ids.fin, "FINANCE");
      expect(await recordBankAccountCall({ accountId: accId, note: "Vendor confirmed the new account on the phone on file" })).toEqual({ success: true, data: null });
      // Finance cannot approve the account
      expect(await approveVendorBankAccount({ accountId: accId })).toMatchObject({ success: false, error: "Only the MD approves a new bank account." });

      as(ids.md, "SUPER_ADMIN");
      expect(await approveVendorBankAccount({ accountId: accId })).toMatchObject({ success: true, data: { released: 2 } });
      const after = await prisma.payout.findUniqueOrThrow({ where: { id: appr.payout.id } });
      // the bank account changed, so the approval was cancelled: it goes back to the MD
      expect(after).toMatchObject({ status: "PENDING", holdReason: null, approvedById: null, approvalCancelReason: "Bank account changed after approval" });
    },
    T,
  );
});

describe("finance-ops: test 4, changing an approved amount cancels the approval", () => {
  it(
    "a new amount sends the payment back to the MD, however it is changed",
    async () => {
      const { payout } = await provedPayment({ amount: 41000 });
      as(ids.fin, "FINANCE");
      const run = await addToRun({ payoutIds: [payout.id] });
      as(ids.md, "SUPER_ADMIN");
      expect((await approvePayments({ runId: run.success ? run.data.runId : "", payoutIds: [payout.id] })).success).toBe(true);

      await prisma.payout.update({ where: { id: payout.id }, data: { amount: 40000 } });
      const after = await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } });
      expect(after).toMatchObject({ status: "PENDING", approvedById: null, approvedAt: null, approvedAmount: null, approvalCancelReason: "Amount changed after approval" });
      expect(after.approvalCancelledAt).toBeTruthy();
      // and so it cannot be paid
      as(ids.fin, "FINANCE");
      expect((await markPayoutPaid(payout.id)).success).toBe(false);
    },
    T,
  );
});

describe("finance-ops: receipts cannot be edited, deleted or back-dated", () => {
  it(
    "refuses a back-dated receipt, an edit, a delete, and a cancel without a reason",
    async () => {
      await guardRefuses(
        prisma.payment.create({ data: { invoiceId: ids.invoice, amount: 1000, method: "CASH", status: "COMPLETED", paidAt: new Date(Date.now() - 3 * 86_400_000) } }),
        /back-dated/,
      );
      const p = await prisma.payment.create({ data: { invoiceId: ids.invoice, amount: 1000, method: "CASH", status: "COMPLETED", paidAt: new Date(), receiptNumber: `RCPT-T-${U}` } });
      await guardRefuses(prisma.payment.update({ where: { id: p.id }, data: { amount: 900 } }), /cannot be edited/);
      await guardRefuses(prisma.payment.update({ where: { id: p.id }, data: { paidAt: new Date(Date.now() - 86_400_000) } }), /cannot be edited/);
      await guardRefuses(prisma.payment.delete({ where: { id: p.id } }), /never deleted/);
      await guardRefuses(prisma.payment.update({ where: { id: p.id }, data: { status: "CANCELLED" } }), /reason/);
      await prisma.payment.update({ where: { id: p.id }, data: { status: "CANCELLED", cancelReason: "Entered twice by mistake" } });
      await guardRefuses(prisma.payment.update({ where: { id: p.id }, data: { status: "COMPLETED" } }), /cannot be reopened/);
    },
    T,
  );

  it(
    "everything is as before while the switch is off",
    async () => {
      await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: false } });
      try {
        const old = await prisma.payment.create({ data: { invoiceId: ids.invoice, amount: 500, method: "CASH", status: "COMPLETED", paidAt: new Date(Date.now() - 5 * 86_400_000) } });
        await prisma.payment.update({ where: { id: old.id }, data: { amount: 400 } });
        await prisma.payment.delete({ where: { id: old.id } });
        const po = await prisma.payout.create({ data: { type: "VENDOR_PAYMENT", amount: 100, vendorId: ids.vendor, status: "PAID", createdById: ids.fin } });
        expect(po.status).toBe("PAID");
      } finally {
        await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: true } });
      }
    },
    T,
  );
});

describe("finance-ops: review fixes", () => {
  it(
    "a payment to a vendor filed as an owner payout cannot enter a run",
    async () => {
      const po = await prisma.payout.create({ data: { type: "OWNER_PAYOUT", amount: 200000, vendorId: ids.vendor, createdById: ids.fin } });
      as(ids.fin, "FINANCE");
      expect(await addToRun({ payoutIds: [po.id] })).toMatchObject({ success: false, error: expect.stringMatching(/must be a vendor payment/) });
      const run = await prisma.finPaymentRun.create({ data: { runDate: new Date("2026-12-28T00:00:00Z"), preparedById: ids.fin } });
      await guardRefuses(prisma.payout.update({ where: { id: po.id }, data: { runId: run.id } }), /must be a vendor payment/);
    },
    T,
  );

  it(
    "whoever put a payment in the run cannot approve it, and approval needs a run",
    async () => {
      const { payout } = await provedPayment({ amount: 15000 });
      const run = await prisma.finPaymentRun.create({ data: { runDate: new Date("2026-12-28T00:00:00Z"), preparedById: ids.fin } });
      await prisma.payout.update({ where: { id: payout.id }, data: { runId: run.id, runAddedById: ids.md } });
      as(ids.md, "SUPER_ADMIN");
      expect(await approvePayments({ runId: run.id, payoutIds: [payout.id] })).toMatchObject({ success: false, error: expect.stringMatching(/put this payment in the run/) });
      await guardRefuses(prisma.payout.update({ where: { id: payout.id }, data: { status: "APPROVED", approvedById: ids.md } }), /prepared a payment cannot approve/);
      const other = await provedPayment({ amount: 16000 });
      await guardRefuses(prisma.payout.update({ where: { id: other.payout.id }, data: { status: "APPROVED", approvedById: ids.md } }), /only inside a payment run/);
    },
    T,
  );

  it(
    "approval fields cannot be written by hand to pay a different amount",
    async () => {
      const { payout } = await provedPayment({ amount: 30000 });
      as(ids.fin, "FINANCE");
      const run = await addToRun({ payoutIds: [payout.id] });
      as(ids.md, "SUPER_ADMIN");
      expect((await approvePayments({ runId: run.success ? run.data.runId : "", payoutIds: [payout.id] })).success).toBe(true);
      await guardRefuses(prisma.payout.update({ where: { id: payout.id }, data: { amount: 90000, approvedAmount: 90000, status: "PAID" } }), /differs from what the MD approved/);
      await guardRefuses(prisma.payout.update({ where: { id: payout.id }, data: { approvedById: ids.fin } }), /Only the MD.s approval sets the approver/);
      // cancelling clears the approval, so it cannot come back approved without the MD
      await prisma.payout.update({ where: { id: payout.id }, data: { status: "CANCELLED" } });
      expect(await prisma.payout.findUniqueOrThrow({ where: { id: payout.id } })).toMatchObject({ approvedById: null, approvedAmount: null });
    },
    T,
  );

  it(
    "advances netted against a bill reduce what can be paid on it",
    async () => {
      const { payout, bill } = await provedPayment({ amount: 100000 });
      await prisma.vendorBill.update({ where: { id: bill.id }, data: { nettedAdvanceAmount: 40000 } });
      as(ids.fin, "FINANCE");
      expect(await addToRun({ payoutIds: [payout.id] })).toMatchObject({ success: false, error: expect.stringMatching(/after advances/) });
    },
    T,
  );

  it(
    "a vendor advance goes only outside a run, with a reason, and only the MD approves it (F20)",
    async () => {
      const mk = () => prisma.payout.create({ data: { type: "VENDOR_PAYMENT", isAdvance: true, amount: 25000, vendorId: ids.vendor, createdById: ids.fin, description: "Synthetic advance" } });
      const adv = await mk();
      as(ids.fin, "FINANCE");
      expect(await addToRun({ payoutIds: [adv.id] })).toMatchObject({ success: false, error: expect.stringMatching(/is an advance: send it outside a run/) });

      // The database refuses it too: in a normal run, or outside one without a reason.
      const day = new Date("2027-06-07T00:00:00Z");
      const normal = await prisma.finPaymentRun.create({ data: { runDate: day, kind: "RUN", preparedById: ids.fin } });
      const noReason = await prisma.finPaymentRun.create({ data: { runDate: day, kind: "OUTSIDE_RUN", reason: "  ", preparedById: ids.fin } });
      for (const r of [normal, noReason]) await guardRefuses(prisma.payout.update({ where: { id: adv.id }, data: { runId: r.id, runAddedById: ids.fin } }), /outside a run, with a reason/);
      await prisma.finPaymentRun.deleteMany({ where: { id: { in: [normal.id, noReason.id] } } });

      const sent = await addToRun({ payoutIds: [adv.id], outsideRunReason: "Decorator needs a booking advance" });
      expect(sent.success).toBe(true);
      const runId = sent.success ? sent.data.runId : "";
      expect(await approvePayments({ runId, payoutIds: [adv.id] })).toEqual({ success: false, error: "Only the MD approves payments." });
      as(ids.md, "SUPER_ADMIN");
      expect((await approvePayments({ runId, payoutIds: [adv.id] })).success).toBe(true);
      expect(await prisma.payout.findUniqueOrThrow({ where: { id: adv.id } })).toMatchObject({ status: "APPROVED", approvedById: ids.md });

      // Turning an approved advance into an ordinary payment cancels the approval.
      expect(await prisma.payout.update({ where: { id: adv.id }, data: { isAdvance: false } })).toMatchObject({ status: "PENDING", approvedById: null });
    },
    T,
  );

  it(
    "Event Operations needs the role grant; a CRM operations login is not enough",
    async () => {
      const crmOps = await prisma.user.create({ data: { email: `finops-crmops-${U}@test.local`, name: "CRM ops", role: "OPERATIONS" } });
      const bill = await prisma.vendorBill.create({ data: { billNumber: `VB-C-${U}`, vendorId: ids.vendor, amount: 1000, status: "APPROVED", createdById: ids.fin } });
      as(crmOps.id, "OPERATIONS");
      expect(await confirmVendorWork({ billId: bill.id })).toMatchObject({ success: false });
      await guardRefuses(prisma.finWorkConfirmation.create({ data: { billId: bill.id, confirmedById: crmOps.id } }), /Event Operations role/);
    },
    T,
  );

  it(
    "the call must be to the number on file when the account was added; new payments during the change are held",
    async () => {
      as(ids.fin, "FINANCE");
      const added = await addVendorBankAccount({ vendorId: ids.vendor3, holderName: "Synthetic Other", upiId: "synthetic@bank" });
      expect(added.success).toBe(true);
      const accId = added.success ? added.data.id : "";
      const later = await prisma.payout.create({ data: { type: "VENDOR_PAYMENT", amount: 500, vendorId: ids.vendor3, createdById: ids.fin } });
      expect((await prisma.payout.findUniqueOrThrow({ where: { id: later.id } })).holdReason).toBe("BANK_CHANGED");
      await prisma.vendor.update({ where: { id: ids.vendor3 }, data: { phone: `93333${String(U).slice(-5)}` } });
      expect(await recordBankAccountCall({ accountId: accId, note: "Vendor confirmed on the phone" })).toMatchObject({ success: false, error: expect.stringMatching(/phone number changed/) });
      await prisma.finVendorBankAccount.update({ where: { id: accId }, data: { calledById: ids.fin, calledAt: new Date(), calledPhone: `93333${String(U).slice(-5)}` } });
      await guardRefuses(prisma.finVendorBankAccount.update({ where: { id: accId }, data: { status: "ACTIVE", approvedById: ids.md } }), /number already on file/);
    },
    T,
  );

  it(
    "only the CEO can switch Finance controls off or grant money roles while they are on",
    async () => {
      as(ids.mgmt, "STAFF");
      expect(await setHrOpsFlag("finance_ops", false)).toMatchObject({ success: false, error: expect.stringMatching(/only the CEO/) });
      expect(await grantHrOpsRole({ userId: ids.ops, role: "FINANCE" })).toMatchObject({ success: false, error: expect.stringMatching(/only the CEO/) });
      expect((await prisma.hrOpsFlag.findUniqueOrThrow({ where: { key: "finance_ops" } })).enabled).toBe(true);
    },
    T,
  );

  it(
    "switching on sends payouts approved under the old rules back for the MD's approval",
    async () => {
      await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: false } });
      const old = await prisma.payout.create({ data: { type: "OWNER_PAYOUT", amount: 1000, status: "APPROVED", approvedById: ids.fin, createdById: ids.md } });
      as(ids.md, "SUPER_ADMIN");
      expect((await setHrOpsFlag("finance_ops", true)).success).toBe(true);
      expect(await prisma.payout.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ status: "PENDING", approvedById: null });
    },
    T,
  );
});
