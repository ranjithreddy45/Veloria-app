import { redirect } from "next/navigation";
import { ReceiptTextIcon, IndianRupeeIcon, ClockIcon, FileCheck2Icon } from "lucide-react";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { listVendorBills, getBillableBookingVendors } from "@/actions/vendor-bill.actions";
import { getVendors } from "@/actions/vendor.actions";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { formatINR } from "@/lib/utils";
import { BillsTable } from "./_components/bills-table";
import { NewBillButton } from "./_components/new-bill-button";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata = {
  title: "Vendor bills",
};

export default async function VendorBillsPage() {
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!hasPermission(role, "payouts:read")) redirect("/payouts");

  const [bills, billable, vendorsResult, financeOps] = await Promise.all([
    listVendorBills(),
    getBillableBookingVendors(),
    // The Manual tab needs the vendor DIRECTORY. It previously reused the
    // billable lines, so with every agreed line billed the picker was empty.
    getVendors({ status: "ACTIVE", limit: 500 }),
    // finance-ops step 3: bill due dates are shown only while Finance controls are on.
    isHrOpsFlagOn("finance_ops"),
  ]);

  // getVendors returns { data: { data, total, ... } } — the rows are nested one
  // level, same as the vendors page reads them.
  const vendors = vendorsResult.success
    ? (vendorsResult.data.data as { id: string; name: string }[]).map((v) => ({
        id: v.id,
        name: v.name,
      }))
    : [];

  const moneyHidden = bills.some((b) => b.moneyHidden);
  const totalOutstanding = bills.reduce((s, b) => s + (b.outstanding ?? 0), 0);
  const awaitingApproval = bills.filter((b) => b.effectiveStatus === "DRAFT").length;
  const approvedOutstanding = bills.filter(
    (b) => b.effectiveStatus === "APPROVED" && (b.outstanding ?? 0) > 0
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        aura
        icon={ReceiptTextIcon}
        accent="emerald"
        title="Vendor bills"
        description="Accrue what vendors are owed and reconcile against payouts."
      >
        <NewBillButton billable={billable} vendors={vendors} showDueDate={financeOps} />
      </PageHeader>

      {/* Stat strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile
          label="Total outstanding"
          value={moneyHidden ? "Hidden" : formatINR(totalOutstanding)}
          accent="rose"
          icon={<IndianRupeeIcon className="size-4" />}
          sub={moneyHidden ? "MD and Finance only" : `${bills.length} bill${bills.length === 1 ? "" : "s"}`}
        />
        <StatTile
          label="Awaiting approval"
          value={awaitingApproval}
          accent="amber"
          icon={<ClockIcon className="size-4" />}
          sub="Draft bills to review"
        />
        <StatTile
          label="Approved · owing"
          value={moneyHidden ? "Hidden" : approvedOutstanding}
          accent="emerald"
          icon={<FileCheck2Icon className="size-4" />}
          sub={moneyHidden ? "MD and Finance only" : "Accrued, not yet fully paid"}
        />
      </div>

      <BillsTable data={bills} showDueDate={financeOps} />
    </div>
  );
}
