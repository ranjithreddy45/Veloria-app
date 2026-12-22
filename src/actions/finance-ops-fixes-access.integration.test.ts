// finance-ops: review findings 12-15. With the switch on, payment proofs, bank
// statement files and what a vendor was paid are for the MD and Finance only.
// Switch off: nothing changes. Synthetic data only; needs a database ending _test.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: { id: "", role: "ADMIN", name: "x" } }));
vi.mock("@/../auth", () => ({ auth: vi.fn(async () => session) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { getPayoutProof } from "./payout.actions";
import { listVendorBills } from "./vendor-bill.actions";
import { getHrOpsMenu } from "@/lib/hr-ops/server/menu";
import { GET } from "@/app/api/finance/monthly/statements/[id]/route";

const describe = vitestDescribe.skipIf(!new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.endsWith("_test"));
const U = Date.now();
const T = 60_000;
const ids = { admin: "", fin: "", vendor: "", bill: "", payout: "", statement: "" };
let before: boolean | null = null;
const as = (id: string, role: string) => { session.user = { id, role, name: "x" }; };
const setSwitch = (enabled: boolean) =>
  prisma.hrOpsFlag.upsert({ where: { key: "finance_ops" }, create: { key: "finance_ops", enabled }, update: { enabled } });
const file = () => GET(new Request("http://localhost/x"), { params: Promise.resolve({ id: ids.statement }) });
const PDF = `data:application/pdf;base64,${Buffer.from("%PDF-1.4 synthetic").toString("base64")}`;

describe("finance-ops: who can open payment proofs, statements and paid amounts", () => {
  beforeAll(async () => {
    before = (await prisma.hrOpsFlag.findUnique({ where: { key: "finance_ops" } }))?.enabled ?? null;
    await setSwitch(false);
    const mk = (role: "ADMIN" | "FINANCE") =>
      prisma.user.create({ data: { name: `Access ${role}`, email: `fa-${role}-${U}@example.test`.toLowerCase(), role } });
    ids.admin = (await mk("ADMIN")).id;
    ids.fin = (await mk("FINANCE")).id;
    ids.vendor = (await prisma.vendor.create({ data: { name: `Access Vendor ${U}`, category: "OTHER", phone: `9${String(U).slice(-9)}` } })).id;
    ids.bill = (await prisma.vendorBill.create({ data: { billNumber: `VB-FA-${U}`, vendorId: ids.vendor, amount: 50_000, expenseCode: "5000", status: "APPROVED", approvedAt: new Date() } })).id;
    ids.payout = (await prisma.payout.create({ data: { type: "VENDOR_PAYMENT", vendorId: ids.vendor, billId: ids.bill, amount: 50_000, status: "PAID", paidAt: new Date(), proofUrl: PDF } })).id;
    ids.statement = (await prisma.finBankStatement.create({ data: { fileName: "s.pdf", fileUrl: PDF, contentType: "application/pdf", periodYear: 2040, periodMonth: 1, uploadedById: ids.admin } })).id;
  }, T);

  afterAll(async () => {
    if (!ids.admin) return;
    await setSwitch(false);
    await prisma.finBankStatement.deleteMany({ where: { id: ids.statement } });
    await prisma.payout.deleteMany({ where: { id: ids.payout } });
    await prisma.vendorBill.deleteMany({ where: { id: ids.bill } });
    await prisma.vendor.deleteMany({ where: { id: ids.vendor } });
    await prisma.user.deleteMany({ where: { id: { in: [ids.admin, ids.fin] } } });
    if (before == null) await prisma.hrOpsFlag.deleteMany({ where: { key: "finance_ops" } });
    else await setSwitch(before);
  }, T);

  const bill = async () => (await listVendorBills()).find((b) => b.id === ids.bill);

  it("switch off: an Admin sees all of it, as today, and the menu hides the finance pages", async () => {
    as(ids.admin, "ADMIN");
    expect((await getPayoutProof(ids.payout)).success).toBe(true);
    expect((await file()).status).toBe(200);
    expect(await bill()).toMatchObject({ paid: 50_000, outstanding: 0, effectiveStatus: "PAID", moneyHidden: false });
    expect((await getHrOpsMenu({ id: ids.admin, role: "ADMIN" })).financeOps).toBe(false);
  }, T);

  it("switch on: an Admin is refused, Finance is not", async () => {
    await setSwitch(true);
    as(ids.admin, "ADMIN");
    expect(await getPayoutProof(ids.payout)).toMatchObject({ success: false, error: expect.stringMatching(/Only the MD and Finance/) });
    expect((await file()).status).toBe(403);
    expect(await bill()).toMatchObject({ amount: 50_000, paid: null, outstanding: null, nettedAdvance: null, effectiveStatus: "APPROVED", moneyHidden: true });
    expect((await getHrOpsMenu({ id: ids.admin, role: "ADMIN" })).financeOps).toBe(true);
    as(ids.fin, "FINANCE");
    expect((await getPayoutProof(ids.payout)).success).toBe(true);
    expect((await file()).status).toBe(200);
    expect(await bill()).toMatchObject({ paid: 50_000, effectiveStatus: "PAID" });
  }, T);
});
