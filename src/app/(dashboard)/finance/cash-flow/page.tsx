import { redirect } from "next/navigation";
import Link from "next/link";
import { BarChart3, CalendarDays, Info } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { formatINR } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { IconTile, ListRow, SectionCard } from "@/components/ui/list-card";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { EmptyState } from "@/components/ui/empty-state";
import { getCashForecast } from "@/actions/finance-cashflow.actions";
import { StressToggle } from "../_components/cash-stress-toggle";
import { CashFlowChart, CashFlowTable } from "../_components/cash-flow-table";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { canSeeMoney } from "@/lib/finance-ops/server/money";
import { NotForYou } from "../money/_components/money-bits";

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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cash Flow"
        description="Stress-test the next 13 weeks: open receivables coming in against an estimated weekly burn, and how many weeks of runway that leaves."
        actions={<StressToggle stress={stress} />}
      />

      {finOps && (
        <SectionCard flush>
          <ListRow
            href="/finance/money/forecast"
            lead={
              <IconTile tone="teal">
                <CalendarDays />
              </IconTile>
            }
            title="Daily cash forecast to month end"
            sub="From the imported bank statement, money due from events with an advance, and approved and known payments. The 13-week view below is a ledger estimate."
            end={<span className="font-semibold text-primary max-sm:hidden">Open the forecast</span>}
            className="[&_.truncate]:whitespace-normal"
          />
        </SectionCard>
      )}

      {!forecast.hasData ? (
        <SectionCard>
          <EmptyState
            icon={<BarChart3 className="size-5" />}
            title="No ledger data yet"
            description="The cash-flow forecast is derived from posted journal entries and open invoices. Post some entries or send invoices, then this view will fill in."
            action={
              <Link href="/finance" className={LOOK_BUTTON}>
                Go to Finance
              </Link>
            }
          />
        </SectionCard>
      ) : (
        <>
          {/* The forecast in one line (the owner's design). */}
          <MetricStrip>
            <StatTile label="Cash now" value={formatINR(forecast.cashNow)} sub="Bank GL balance (posted)" />
            <StatTile label="Expected inflow" value={formatINR(forecast.openReceivables)} sub="Open receivables · 13-week horizon" />
            <StatTile label="Weekly burn" value={formatINR(forecast.weeklyBurn)} sub="Avg outflow · last 8 weeks" />
            <StatTile label="Projected · week 13" value={formatINR(forecast.projectedEnd)} sub="Net position at end of horizon" />
            <StatTile
              label="Runway"
              value={forecast.runwayLabel}
              trend={
                forecast.runwayWeekIndex === -1
                  ? { text: "Balance stays positive", tone: "neutral", intent: "good" }
                  : { text: "First week cash goes negative", tone: "neutral", intent: "bad" }
              }
            />
          </MetricStrip>

          <CashFlowChart rows={forecast.rows} stress={forecast.stress} />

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
                ? " The 2-week delay slips every expected collection 2 weeks later."
                : ""}
            </span>
          </p>
        </>
      )}
    </div>
  );
}
