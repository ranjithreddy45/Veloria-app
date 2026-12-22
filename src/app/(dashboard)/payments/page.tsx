import {
  IndianRupeeIcon,
  ClockIcon,
  CalendarIcon,
  CreditCardIcon,
} from "lucide-react";
import { getPayments, getPaymentListTotals } from "@/actions/payment.actions";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { StatTile } from "@/components/ui/stat-tile";
import { PaymentsTable } from "./_components/payments-table";
import { PaymentGatewayStatus } from "./_components/gateway-status";
import { FullSearchForm } from "./_components/full-search-form";
import { formatINR } from "@/lib/utils";
import Link from "next/link";

export const metadata = {
  title: "Payments",
};

// The list loads this many of the newest payments; older ones are reached with
// the full search (?q=), and the headline tiles are summed on the server.
const LIST_LIMIT = 500;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_LABEL = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * ?from=&to= (India days, both included): the payments received in that
 * period. The dashboard's money tiles link here, so the list sums to the tile.
 * Null when either day is missing or not a real day.
 */
function paidRange(from?: string, to?: string): { start: Date; end: Date; label: string } | null {
  if (!from || !to || !DAY_RE.test(from) || !DAY_RE.test(to)) return null;
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  if (a.toISOString().slice(0, 10) !== from || b.toISOString().slice(0, 10) !== to || b < a) return null;
  const IST = 330 * 60 * 1000;
  return {
    start: new Date(a.getTime() - IST),
    end: new Date(b.getTime() + 24 * 60 * 60 * 1000 - IST),
    label: from === to ? DAY_LABEL.format(a) : `${DAY_LABEL.format(a)} – ${DAY_LABEL.format(b)}`,
  };
}

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; from?: string; to?: string }>;
}) {
  const { q, from, to } = await searchParams;
  const query = (q ?? "").trim().slice(0, 100);
  const range = paidRange(from, to);
  const [paymentsResult, totalsResult] = await Promise.all([
    getPayments({
      limit: LIST_LIMIT,
      search: query || undefined,
      hideAbandonedCheckouts: true,
      ...(range ? { paidFrom: range.start, paidTo: range.end } : {}),
    }),
    getPaymentListTotals(),
  ]);

  const payments = paymentsResult.success
    ? paymentsResult.data?.data ?? []
    : [];
  const matching = paymentsResult.success ? paymentsResult.data?.total ?? payments.length : payments.length;
  const rangeSum = paymentsResult.success ? (paymentsResult.data?.sum ?? null) : null;

  const session = await auth();
  const role = (session?.user?.role as string) ?? "";
  const canCancel = hasPermission(role, "payments:update");
  const isManager = hasPermission(role, "payments:cancel");
  const canConfigurePayments = hasPermission(role, "payments:create");

  // ---- Derive headline metrics from existing fields (amount/status/paidAt) ----
  const toNumber = (v: unknown): number => {
    if (typeof v === "number") return v;
    if (v == null) return 0;
    const n = Number(typeof v === "string" ? v : (v as { toString(): string }).toString());
    return Number.isFinite(n) ? n : 0;
  };

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  let collectedTotal = 0;
  let pendingCount = 0;
  let thisMonth = 0;

  for (const p of payments) {
    const amount = toNumber(p.amount);
    if (p.status === "COMPLETED") {
      collectedTotal += amount;
      const when = p.paidAt ?? p.createdAt;
      if (when && new Date(when) >= monthStart) thisMonth += amount;
    }
    if (p.status === "PENDING" || p.status === "PROCESSING") pendingCount += 1;
  }
  // Prefer the server's figures over every payment; the loop above only saw
  // the rows this page loaded (and a search narrows those further).
  if (totalsResult.success) {
    ({ collectedTotal, thisMonth, pendingCount } = totalsResult.data);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        aura
        icon={CreditCardIcon}
        accent="emerald"
        eyebrow={
          <span>
            FINANCE · <span className="numeric">{matching}</span> payment
            {matching === 1 ? "" : "s"} ·{" "}
            <span className="numeric">{formatINR(collectedTotal)}</span> collected
          </span>
        }
        title="Payments"
        help={<PageHelp id="payments" />}
        description="Track payment collections, pending and overdue amounts."
      />

      {/* KPI strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatTile
          label="Collected"
          value={<span className="numeric">{formatINR(collectedTotal)}</span>}
          accent="emerald"
          icon={<IndianRupeeIcon className="size-4" />}
          sub="Completed payments"
        />
        <StatTile
          label="Pending"
          value={pendingCount}
          accent="amber"
          icon={<ClockIcon className="size-4" />}
          sub="Awaiting completion"
        />
        <StatTile
          label="This month"
          value={<span className="numeric">{formatINR(thisMonth)}</span>}
          accent="indigo"
          icon={<CalendarIcon className="size-4" />}
          sub="Collected since the 1st"
        />
      </div>

      {canConfigurePayments && <PaymentGatewayStatus />}

      {range && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3 text-body">
          <span className="font-semibold text-foreground">
            Payments received {range.label}: <span className="numeric">{matching}</span> payment{matching === 1 ? "" : "s"}
            {rangeSum !== null && (
              <>
                {" · "}
                <span className="numeric">{formatINR(rangeSum)}</span>
              </>
            )}
          </span>
          <Link href="/payments" className="text-detail font-medium text-primary hover:underline">
            Show all payments
          </Link>
        </div>
      )}

      {(query || matching > payments.length) && (
        <FullSearchForm
          action="/payments"
          query={query}
          shown={payments.length}
          total={matching}
          noun="payments"
          placeholder="Receipt, invoice no. or customer"
        />
      )}

      <PaymentsTable data={payments} canCancel={canCancel} isManager={isManager} />
    </div>
  );
}
