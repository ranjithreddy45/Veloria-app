import { redirect } from "next/navigation";
import Link from "next/link";
import {
  Wallet, TrendingUp, TrendingDown, LineChart, Gauge, Info, BarChart3,
} from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { formatINR } from "@/lib/utils";
import { WavesIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { getCashForecast } from "@/actions/finance-cashflow.actions";
import { StressToggle } from "../_components/cash-stress-toggle";
import { CashFlowTable } from "../_components/cash-flow-table";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { canSeeMoney } from "@/lib/finance-ops/server/money";
import { NotForYou } from "../money/_components/money-bits";
import { HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata = { title: "Cash Flow · Veloria Grand" };

export default async function CashFlowPage({
  searchParams,
}: {
  searchParams: Promise<{ stress?: string }>;
}) {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!role || !hasPermission(role, "finance:read")) redirect("/dashboard");

  // Finance controls on (docs/finance-ops spec §7): the forecast is for the MD
  // and Finance only, and the dated forecast from records comes first.
  const finOps = await financeOpsOn();
  if (finOps && !canSeeMoney(await getFinActor())) return <NotForYou />;

  const { stress: stressParam } = await searchParams;
  const stress = stressParam === "1" || stressParam === "true";

  const forecast = await getCashForecast(stress);

  const runwayAccent =
    forecast.runwayWeekIndex === -1 ? "emerald"
      : forecast.runwayWeekIndex <= 4 ? "rose"
        : "amber";

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        icon={WavesIcon}
        accent="cyan"
        aura
        title="13-week cash flow"
        description="A rolling forecast of cash on hand — open receivables flowing in against an estimated weekly burn — and how many weeks of runway that leaves."
      >
        <StressToggle stress={stress} />
      </PageHeader>

      {finOps && (
        <Link href="/finance/money/forecast" className="flex flex-wrap items-center justify-between gap-3 rounded-[17px] border border-border bg-card p-5 shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304] transition-colors hover:border-primary">
          <span>
            <span className="block text-[15.5px] font-bold leading-snug tracking-[-0.01em] text-foreground">Daily cash forecast to month end</span>
            <span className="block text-meta text-muted-foreground">From the imported bank statement, money due from events with an advance, and approved and known payments. The 13-week view below is a ledger estimate.</span>
          </span>
          <span className="text-[13px] font-semibold text-primary">Open the forecast →</span>
        </Link>
      )}

      {!forecast.hasData ? (
        <div className="rounded-[17px] border border-border bg-card shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304]">
          <EmptyState
            icon={<BarChart3 className="size-5" />}
            title="No ledger data yet"
            description="The cash-flow forecast is derived from posted journal entries and open invoices. Post some entries or send invoices, then this view will fill in."
            action={
              <Link
                href="/finance"
                className="inline-flex h-10 items-center rounded-[10px] border border-border bg-card px-[15px] text-[13px] font-semibold text-foreground hover:border-primary hover:text-primary"
              >
                Go to Finance
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
            <StatTile
              label="Cash now"
              value={formatINR(forecast.cashNow)}
              accent="blue"
              icon={<Wallet className="size-4" />}
              sub="Bank GL balance (posted)"
            />
            <StatTile
              label="Expected inflow"
              value={formatINR(forecast.openReceivables)}
              accent="emerald"
              icon={<TrendingUp className="size-4" />}
              sub="Open receivables · 13-week horizon"
            />
            <StatTile
              label="Weekly burn"
              value={formatINR(forecast.weeklyBurn)}
              accent="rose"
              icon={<TrendingDown className="size-4" />}
              sub="Avg outflow · last 8 weeks"
            />
            <StatTile
              label="Projected · week 13"
              value={formatINR(forecast.projectedEnd)}
              accent={forecast.projectedEnd < 0 ? "rose" : "indigo"}
              icon={<LineChart className="size-4" />}
              sub="Net position at end of horizon"
            />
            <StatTile
              label="Runway"
              value={forecast.runwayLabel}
              accent={runwayAccent}
              icon={<Gauge className="size-4" />}
              sub={
                forecast.runwayWeekIndex === -1
                  ? "Balance stays positive"
                  : "First week cash goes negative"
              }
            />
          </div>

          <CashFlowTable
            rows={forecast.rows}
            cashNow={forecast.cashNow}
            openReceivables={forecast.openReceivables}
            stress={forecast.stress}
          />

          <p className="flex items-start gap-1.5 text-[12px] leading-relaxed text-muted-foreground">
            <Info className="mt-px size-3.5 shrink-0" />
            <span>
              Outflow is an <span className="font-medium">estimate</span> — a flat
              weekly run-rate from the average posted expense over the last 8 weeks,
              not a scheduled bill list. Inflows are open receivables bucketed by
              their due date.
              {forecast.stress
                ? " Stress mode slips every expected collection 2 weeks later."
                : ""}
            </span>
          </p>
        </>
      )}
    </div>
  );
}
