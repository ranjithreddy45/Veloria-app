import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, Building2, CheckCircle2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/list-card";
import { RowTitle, Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { LOOK_HERO, LOOK_HERO_EYEBROW, LOOK_HERO_FIGURE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { canSeeMoney, loadMoney } from "@/lib/finance-ops/server/money";
import { ApproveCreditButton } from "./_components/money-actions";
import { asOf, bankSource, day, money, MoneyOff, monthTitle, NotForYou, NowCell, PointsCell, targetText, VIEW_OF } from "./_components/money-bits";
import { CARD_ROW, PHONE_TAPS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata = { title: "Money at a glance · Veloria Grand" };
export const dynamic = "force-dynamic";

// Screen 4 (docs/finance-ops/screens/4-money-at-a-glance.html): one plain
// sentence, cash today and to month end, the five numbers, what needs the MD,
// and events held by property with money due and profit.
export default async function MoneyAtAGlancePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const actor = await getFinActor();
  if (!actor) redirect("/sign-in");
  if (!(await financeOpsOn())) return <MoneyOff />;
  if (!canSeeMoney(actor)) return <NotForYou />;
  const { month } = await searchParams;
  const d = await loadMoney(new Date(), { month });
  const f = d.forecast;
  const end = day(f.endKey);
  const prev = new Date(Date.UTC(Number(d.month.slice(0, 4)), Number(d.month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
  const thisMonth = d.todayKey.slice(0, 7);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={
          <span className="inline-flex flex-wrap items-center gap-2">
            Finance, {monthTitle(d.month)}, as of {asOf(d.todayKey)}
            {d.trial && (
              <Badge variant="gold" dot>
                Trial month: numbers shown, not used for ratings
              </Badge>
            )}
          </span>
        }
        title="Money at a glance"
        // The MD's one plain sentence (it was the page's heading): full ink, so it still reads first.
        description={<span className="font-[620] text-foreground">{d.headline.text}</span>}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href={`/finance/money?month=${prev}`}>Previous month</Link>
            </Button>
            {d.month !== thisMonth && (
              <Button variant="outline" asChild>
                <Link href="/finance/money">This month</Link>
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link href="/finance/accountability">Who did what</Link>
            </Button>
            {actor.isMd && (
              <Button variant="outline" asChild>
                <Link href="/finance/money/settings">Targets and warning level</Link>
              </Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] lg:items-start">
        <section className={`${LOOK_HERO} gap-4! lg:col-start-2 lg:row-start-1`} aria-label="Cash in the bank today">
          <div>
            <h2 className={LOOK_HERO_EYEBROW}>Cash in the bank today</h2>
            <div className={`${LOOK_HERO_FIGURE} mt-2 tabular-nums`}>{money(f.bank)}</div>
            {d.bank && <p className="mt-2 text-[12.5px] leading-snug text-white/75">{bankSource(d.bank)}</p>}
          </div>
          <div className="flex flex-col text-[13px]">
            <Row label={`Coming in by ${end}`} value={money(f.comingIn)} />
            <Row label={`Going out by ${end}`} value={money(f.goingOut)} />
            <Row label={`Left on ${end}`} value={money(f.left)} />
            <Row label={f.lowest ? `Lowest day, ${day(f.lowest.key)}` : "Lowest day"} value={f.lowest ? money(f.lowest.amount) : "Not known"} strong />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-40 text-[12.5px] leading-snug text-white/75">
              {f.bank == null
                ? "No bank statement imported yet, so the balance is not known."
                : f.belowWarning
                  ? `Below the warning level of ${money(f.warningLevel)} from ${day(f.firstBelowKey)}.`
                  : `Warning level is ${money(f.warningLevel)}.`}
            </p>
            <Link
              href="/finance/money/forecast"
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-[10px] border border-white/25 bg-white/10 px-[15px] text-[13px] font-[620] text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              See every line
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </section>

        <SectionCard
          title="Five numbers"
          action={
            <span className="flex items-baseline gap-1.5">
              <b className="text-[21px] font-[680] leading-none tracking-[-0.035em] tabular-nums text-foreground">{d.score.possible ? d.score.totalShown : "—"}</b>
              <span className="text-[12.5px] text-muted-foreground">of 100 points</span>
            </span>
          }
          flush
          className="lg:col-start-1 lg:row-start-1"
        >
          {/* Phone: one block per number. */}
          <ul className="sm:hidden">
            {d.score.rows.map((r) => (
              <li key={r.key} className="space-y-1 border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3">
                <Link href={`/finance/money/${VIEW_OF[r.key]}?month=${d.month}`} className={`${LOOK_ROW_NAME} flex min-h-10 items-center underline-offset-4 hover:text-primary hover:underline`}>
                  {r.label}
                </Link>
                <div className="flex flex-wrap justify-between gap-x-4 text-[13px]">
                  <span>
                    <NowCell r={r} /> <span className="text-muted-foreground">· target {targetText(r, d.month)}</span>
                  </span>
                  <PointsCell r={r} />
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <Table className="min-w-[520px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-1/2">Number</TableHead>
                  <TableHead className="text-right">Now</TableHead>
                  <TableHead className="text-right">Target</TableHead>
                  <TableHead className="text-right">Points</TableHead>
                  <TableHead className="w-[34px]">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.score.rows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell>
                      <RowTitle
                        href={`/finance/money/${VIEW_OF[r.key]}?month=${d.month}`}
                        sub={!r.leftOut && r.key !== "closed" ? `${r.done} of ${r.total}` : undefined}
                      >
                        {r.label}
                      </RowTitle>
                    </TableCell>
                    <TableCell className="text-right">{r.key === "closed" && !r.leftOut && d.records.closed.closedKey ? <span>{day(d.records.closed.closedKey)} · <NowCell r={r} /></span> : <NowCell r={r} />}</TableCell>
                    <TableCell className="text-right">{targetText(r, d.month)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <PointsCell r={r} />
                    </TableCell>
                    <TableRowChevron href={`/finance/money/${VIEW_OF[r.key]}?month=${d.month}`} label={`Open ${r.label}`} />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3 text-[12px] leading-relaxed text-muted-foreground sm:px-[22px]">
            Scores support decisions. They never change pay or start disciplinary action on their own. Finance is not scored on profit.
          </p>
        </SectionCard>
      </div>

      <SectionCard title={`Needs you: ${d.needs.length}`} flush bodyClassName={PHONE_TAPS}>
        {d.needs.length === 0 && (
          <EmptyState
            icon={<CheckCircle2 className="size-5" />}
            title="Nothing needs you today"
            description="A decision shows here when a payment, a credit or the cash level needs the MD or Finance."
          />
        )}
        {d.needs.map((n) => (
          <div key={n.id} className={CARD_ROW}>
            <div className="min-w-0 flex-1">
              <div className={LOOK_ROW_NAME}>{n.title}</div>
              <div className={LOOK_ROW_SUB}>{n.detail}</div>
            </div>
            {n.creditId && actor.isMd ? (
              <ApproveCreditButton id={n.creditId} />
            ) : n.href ? (
              <Button asChild variant="outline" className="shrink-0">
                <Link href={n.href}>{n.button ?? "Open"}</Link>
              </Button>
            ) : null}
          </div>
        ))}
      </SectionCard>

      <div className="space-y-3">
        <SectionCard
          title="Events held, by property"
          description="Profit before owner share and overheads. Costs are estimates until an event is closed."
          flush
        >
          {d.property.rows.length === 0 ? (
            <EmptyState
              icon={<Building2 className="size-5" />}
              title={`No events held yet in ${monthTitle(d.month)}`}
              description="Each property shows here after its first event of the month, with what was billed, what is still due and the profit."
            />
          ) : (
            <>
              {/* Phone: one block per property, money due and profit first. */}
              <ul className="sm:hidden">
                {d.property.rows.map((p) => (
                  <li key={p.venueId ?? "none"} className="space-y-1 border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3">
                    <Link href={`/finance/money/events?month=${d.month}${p.venueId ? `&venue=${p.venueId}` : ""}`} className={`${LOOK_ROW_NAME} flex min-h-10 items-center underline-offset-4 hover:text-primary hover:underline`}>
                      <span>
                        {p.venueName} <span className="font-normal text-muted-foreground">· {p.events} {p.events === 1 ? "event" : "events"}</span>
                      </span>
                    </Link>
                    <p className="text-[13px]">
                      Profit {money(p.profit)}{p.margin == null ? "" : ` (${Math.round(p.margin)}%)`} <span className="text-muted-foreground">on {money(p.billed)} billed</span>
                    </p>
                    <p className="text-[13px]">{p.due >= 1 ? <Badge variant="red" dot>{money(p.due)} unpaid</Badge> : <span className="text-muted-foreground">Nothing due</span>}</p>
                  </li>
                ))}
                <li className="border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3 text-[13px] font-bold">
                  Total: profit {money(d.property.total.profit)} on {money(d.property.total.billed)} billed{d.property.total.due >= 1 ? `, ${money(d.property.total.due)} unpaid` : ""}
                </li>
              </ul>
              <Table className="hidden min-w-[720px] sm:table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Property</TableHead>
                    <TableHead className="text-right">Events</TableHead>
                    <TableHead className="text-right">Billed</TableHead>
                    <TableHead className="text-right">Still due</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                    <TableHead className="text-right">Profit</TableHead>
                    <TableHead className="text-right">Margin</TableHead>
                    <TableHead className="w-[34px]">
                      <span className="sr-only">Open</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.property.rows.map((p) => {
                    const href = `/finance/money/events?month=${d.month}${p.venueId ? `&venue=${p.venueId}` : ""}`;
                    return (
                      <TableRow key={p.venueId ?? "none"}>
                        <TableCell>
                          <RowTitle href={href}>{p.venueName}</RowTitle>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{p.events}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(p.billed)}</TableCell>
                        <TableCell className="text-right tabular-nums">{p.due >= 1 ? <Badge variant="red" dot>{money(p.due)} unpaid</Badge> : "₹0"}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(p.cost)}</TableCell>
                        <TableCell className="text-right tabular-nums"><b>{money(p.profit)}</b></TableCell>
                        <TableCell className="text-right tabular-nums">{p.margin == null ? "—" : `${Math.round(p.margin)}%`}</TableCell>
                        <TableRowChevron href={href} label={`Open ${p.venueName}`} />
                      </TableRow>
                    );
                  })}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="font-bold">Total</TableCell>
                    <TableCell className="text-right font-bold tabular-nums">{d.property.total.events}</TableCell>
                    <TableCell className="text-right font-bold tabular-nums">{money(d.property.total.billed)}</TableCell>
                    <TableCell className="text-right font-bold tabular-nums">{money(d.property.total.due)}</TableCell>
                    <TableCell className="text-right font-bold tabular-nums">{money(d.property.total.cost)}</TableCell>
                    <TableCell className="text-right font-bold tabular-nums">{money(d.property.total.profit)}</TableCell>
                    <TableCell className="text-right font-bold tabular-nums">{d.property.total.margin == null ? "—" : `${Math.round(d.property.total.margin)}%`}</TableCell>
                    <TableCell />
                  </TableRow>
                </TableFooter>
              </Table>
            </>
          )}
        </SectionCard>
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">
          Shown apart from profit: owner&apos;s share recorded on these events {money(d.property.total.ownerShare)}, owner payouts due this month {money(d.ownerPayoutsDue)}, overheads due this month (rent, salaries, utilities) {money(d.overheads)}. Billed is before GST.
        </p>
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 border-t border-white/20 py-2.5 ${strong ? "font-semibold" : ""}`}>
      <span className="text-white/85">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}
