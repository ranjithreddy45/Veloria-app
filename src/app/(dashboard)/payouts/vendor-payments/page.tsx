import Link from "next/link";
import { redirect } from "next/navigation";
import { HandCoinsIcon, IndianRupeeIcon, CheckCircleIcon, ClockIcon, ReceiptTextIcon } from "lucide-react";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { countUnsyncedQuotations, getVendorPayments, type VendorPaymentFilters } from "@/actions/vendor-payments.actions";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { Button } from "@/components/ui/button";
import { formatINR } from "@/lib/utils";
import { VendorPaymentsView } from "./_components/vendor-payments-view";
import { SyncBookedQuotesBanner } from "./_components/sync-booked-quotes-banner";
import { HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata = {
  title: "Vendor payments",
};

type SearchParams = { status?: string; month?: string; vendor?: string; q?: string };

const STATUSES = new Set(["ALL", "PENDING", "PARTIAL", "FULL"]);

export default async function VendorPaymentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!hasPermission(role, "payouts:read")) redirect("/payouts");
  const canRecord = hasPermission(role, "payouts:approve");
  const currentUserId = (session?.user as { id?: string } | undefined)?.id ?? "";

  const sp = await searchParams;
  const filters: VendorPaymentFilters = {
    status: (STATUSES.has(sp.status ?? "") ? sp.status : "ALL") as VendorPaymentFilters["status"],
    month: /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month : undefined,
    vendorId: sp.vendor || undefined,
    search: sp.q?.slice(0, 100) || undefined,
  };

  const [res, unsynced] = await Promise.all([
    getVendorPayments(filters),
    canRecord ? countUnsyncedQuotations() : Promise.resolve({ ready: 0, needsReview: [] }),
  ]);
  const data = res.success
    ? res.data
    : { groups: [], totals: { amount: 0, paid: 0, outstanding: 0, count: 0, byStatus: { PENDING: 0, PARTIAL: 0, FULL: 0 } }, vendors: [], truncated: false };
  const t = data.totals;
  const owing = t.byStatus.PENDING + t.byStatus.PARTIAL;
  const paidPct = t.amount > 0 ? Math.round((t.paid / t.amount) * 100) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        aura
        title="Vendor payments"
        eyebrow={
          <span>
            <span className="numeric">{t.count}</span> vendor line{t.count === 1 ? "" : "s"} ·{" "}
            <span className="numeric">{formatINR(t.outstanding)}</span> outstanding
          </span>
        }
        description="What each vendor is owed for every booked event, what has been paid, and what is still due. Amounts come from the vendor price frozen on the quotation — internal only, never shown to customers."
      >
        <Button asChild variant="outline">
          <Link href="/payouts/bills">
            <ReceiptTextIcon className="mr-2 size-4" />
            Vendor bills
          </Link>
        </Button>
      </PageHeader>

      {!res.success && (
        <p className="rounded-[17px] border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{res.error}</p>
      )}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile
          label="Quoted vendor cost"
          value={<span className="numeric">{formatINR(t.amount)}</span>}
          accent="indigo"
          icon={<HandCoinsIcon className="size-4" />}
          sub={`${t.count} vendor line${t.count === 1 ? "" : "s"}`}
        />
        <StatTile
          label="Paid"
          value={<span className="numeric">{formatINR(t.paid)}</span>}
          accent="emerald"
          icon={<CheckCircleIcon className="size-4" />}
          pct={paidPct}
          sub={`${paidPct}% of vendor cost`}
        />
        <StatTile
          label="Outstanding"
          value={<span className="numeric">{formatINR(t.outstanding)}</span>}
          accent="rose"
          icon={<IndianRupeeIcon className="size-4" />}
          sub={`${owing} line${owing === 1 ? "" : "s"} still owing`}
        />
        <StatTile
          label="Payment status"
          value={<span className="numeric">{t.byStatus.FULL} fully paid</span>}
          accent="amber"
          icon={<ClockIcon className="size-4" />}
          sub={`${t.byStatus.PENDING} pending · ${t.byStatus.PARTIAL} partial`}
        />
      </div>

      {canRecord && (unsynced.ready > 0 || unsynced.needsReview.length > 0) && (
        <SyncBookedQuotesBanner count={unsynced.ready} needsReview={unsynced.needsReview} />
      )}

      <VendorPaymentsView
        groups={data.groups}
        totals={data.totals}
        vendors={data.vendors}
        truncated={data.truncated}
        canRecord={canRecord}
        currentUserId={currentUserId}
        isSuperAdmin={role === "SUPER_ADMIN"}
        filters={{ status: filters.status ?? "ALL", month: filters.month ?? "", vendor: filters.vendorId ?? "", q: filters.search ?? "" }}
      />
    </div>
  );
}
