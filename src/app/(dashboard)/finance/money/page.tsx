import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { canSeeMoney, loadMoney } from "@/lib/finance-ops/server/money";
import { ApproveCreditButton } from "./_components/money-actions";
import { asOf, bankSource, day, money, MoneyOff, monthTitle, NotForYou, NowCell, PointsCell, targetText, VIEW_OF } from "./_components/money-bits";
import { CARD_LOOK } from "@/app/(dashboard)/finance/_lib/look";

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
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-meta text-muted-foreground">
            Finance, {monthTitle(d.month)}, as of {asOf(d.todayKey)}
            {d.trial && (
              <Badge variant="warning" className="ml-2">
                Trial month: numbers shown, not used for ratings
              </Badge>
            )}
          </p>
          <h1 className="text-h2 font-bold leading-tight tracking-tight sm:text-h1">{d.headline.text}</h1>
          <p className="text-meta">
            <Link href={`/finance/money?month=${prev}`} className="text-primary underline-offset-4 hover:underline">
              Previous month
            </Link>
            {d.month !== thisMonth && (
              <>
                {" · "}
                <Link href="/finance/money" className="text-primary underline-offset-4 hover:underline">
                  This month
                </Link>
              </>
            )}
            {" · "}
            <Link href="/finance/accountability" className="text-primary underline-offset-4 hover:underline">
              Who did what
            </Link>
            {actor.isMd && (
              <>
                {" · "}
                <Link href="/finance/money/settings" className="text-primary underline-offset-4 hover:underline">
                  Targets and warning level
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-h1 font-bold tabular-nums">{d.score.possible ? d.score.totalShown : "—"}</span>
          <span className="text-meta text-muted-foreground">of 100 points</span>
        </div>
      </header>

      <div className="flex flex-wrap gap-6">
        <section className="flex min-w-[300px] flex-1 flex-col gap-4 rounded-[18px] bg-primary p-6 text-primary-foreground">
          <h2 className="text-body font-semibold opacity-90">Cash in the bank today</h2>
          <div className="text-display font-bold tabular-nums">{money(f.bank)}</div>
          {d.bank && <p className="-mt-3 text-meta opacity-90">{bankSource(d.bank)}</p>}
          <div className="flex flex-col text-body">
            <Row label={`Coming in by ${end}`} value={money(f.comingIn)} />
            <Row label={`Going out by ${end}`} value={money(f.goingOut)} />
            <Row label={`Left on ${end}`} value={money(f.left)} />
            <Row label={f.lowest ? `Lowest day, ${day(f.lowest.key)}` : "Lowest day"} value={f.lowest ? money(f.lowest.amount) : "Not known"} strong />
          </div>
          <p className="text-meta opacity-90">
            {f.bank == null
              ? "No bank statement imported yet, so the balance is not known."
              : f.belowWarning
                ? `Below the warning level of ${money(f.warningLevel)} from ${day(f.firstBelowKey)}.`
                : `Warning level is ${money(f.warningLevel)}.`}{" "}
            <Link href="/finance/money/forecast" className="font-semibold underline underline-offset-4">
              See every line
            </Link>
          </p>
        </section>

        <Card className={`${CARD_LOOK} min-w-0 flex-[999_1_560px]`}>
          <CardContent className="space-y-2 p-6">
            <h2 className="text-title font-bold">Five numbers</h2>
            {/* Phone: one block per number. */}
            <ul className="divide-y sm:hidden">
              {d.score.rows.map((r) => (
                <li key={r.key} className="space-y-1 py-3">
                  <Link href={`/finance/money/${VIEW_OF[r.key]}?month=${d.month}`} className="block font-semibold underline-offset-4 hover:underline">
                    {r.label}
                  </Link>
                  <div className="flex flex-wrap justify-between gap-x-4 text-body">
                    <span>
                      <NowCell r={r} /> <span className="text-muted-foreground">· target {targetText(r, d.month)}</span>
                    </span>
                    <PointsCell r={r} />
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto sm:block">
              <Table className="min-w-[520px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-1/2">Number</TableHead>
                    <TableHead className="text-right">Now</TableHead>
                    <TableHead className="text-right">Target</TableHead>
                    <TableHead className="text-right">Points</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.score.rows.map((r) => (
                    <TableRow key={r.key}>
                      <TableCell className="font-semibold">
                        <Link href={`/finance/money/${VIEW_OF[r.key]}?month=${d.month}`} className="underline-offset-4 hover:underline">
                          {r.label}
                        </Link>
                        {!r.leftOut && r.key !== "closed" && (
                          <span className="block text-meta font-normal text-muted-foreground">
                            {r.done} of {r.total}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">{r.key === "closed" && !r.leftOut && d.records.closed.closedKey ? <span>{day(d.records.closed.closedKey)} · <NowCell r={r} /></span> : <NowCell r={r} />}</TableCell>
                      <TableCell className="text-right">{targetText(r, d.month)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <PointsCell r={r} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="text-meta text-muted-foreground">Scores support decisions. They never change pay or start disciplinary action on their own. Finance is not scored on profit.</p>
          </CardContent>
        </Card>
      </div>

      <section className="space-y-3">
        <h2 className="text-title font-bold">Needs you: {d.needs.length}</h2>
        <Card className={CARD_LOOK}>
          <CardContent className="divide-y p-0">
            {d.needs.length === 0 && <p className="p-5 text-body text-muted-foreground">Nothing needs you today.</p>}
            {d.needs.map((n) => (
              <div key={n.id} className="flex flex-wrap items-center gap-4 p-5">
                <div className="min-w-0 flex-[1_1_320px] space-y-1">
                  <div className="text-body font-semibold">{n.title}</div>
                  <div className="text-body text-muted-foreground">{n.detail}</div>
                </div>
                {n.creditId && actor.isMd ? (
                  <ApproveCreditButton id={n.creditId} />
                ) : n.href ? (
                  <Button asChild size="lg">
                    <Link href={n.href}>{n.button ?? "Open"}</Link>
                  </Button>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-title font-bold">Events held, by property</h2>
          <span className="text-meta text-muted-foreground">Profit before owner share and overheads. Costs are estimates until an event is closed.</span>
        </div>
        <Card className={CARD_LOOK}>
          <CardContent className="overflow-x-auto p-0">
            {d.property.rows.length === 0 ? (
              <p className="p-5 text-body text-muted-foreground">No events held yet in {monthTitle(d.month)}.</p>
            ) : (
              <>
              {/* Phone: one block per property, money due and profit first. */}
              <ul className="divide-y sm:hidden">
                {d.property.rows.map((p) => (
                  <li key={p.venueId ?? "none"} className="space-y-1 px-5 py-3">
                    <Link href={`/finance/money/events?month=${d.month}${p.venueId ? `&venue=${p.venueId}` : ""}`} className="block font-semibold underline-offset-4 hover:underline">
                      {p.venueName} <span className="font-normal text-muted-foreground">· {p.events} {p.events === 1 ? "event" : "events"}</span>
                    </Link>
                    <p className="text-body">
                      Profit {money(p.profit)}{p.margin == null ? "" : ` (${Math.round(p.margin)}%)`} <span className="text-muted-foreground">on {money(p.billed)} billed</span>
                    </p>
                    <p className="text-body">{p.due >= 1 ? <span className="font-semibold text-destructive">{money(p.due)} unpaid</span> : <span className="text-muted-foreground">Nothing due</span>}</p>
                  </li>
                ))}
                <li className="px-5 py-3 text-body font-bold">
                  Total: profit {money(d.property.total.profit)} on {money(d.property.total.billed)} billed{d.property.total.due >= 1 ? `, ${money(d.property.total.due)} unpaid` : ""}
                </li>
              </ul>
              <Table className="hidden min-w-[720px] sm:table">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Property</TableHead>
                    <TableHead className="text-right">Events</TableHead>
                    <TableHead className="text-right">Billed</TableHead>
                    <TableHead className="text-right">Still due</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                    <TableHead className="text-right">Profit</TableHead>
                    <TableHead className="pr-5 text-right">Margin</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.property.rows.map((p) => (
                    <TableRow key={p.venueId ?? "none"}>
                      <TableCell className="pl-5 font-semibold">
                        <Link href={`/finance/money/events?month=${d.month}${p.venueId ? `&venue=${p.venueId}` : ""}`} className="underline-offset-4 hover:underline">
                          {p.venueName}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right">{p.events}</TableCell>
                      <TableCell className="text-right">{money(p.billed)}</TableCell>
                      <TableCell className="text-right">{p.due >= 1 ? <span className="font-semibold text-destructive">{money(p.due)} unpaid</span> : "₹0"}</TableCell>
                      <TableCell className="text-right">{money(p.cost)}</TableCell>
                      <TableCell className="text-right">{money(p.profit)}</TableCell>
                      <TableCell className="pr-5 text-right">{p.margin == null ? "—" : `${Math.round(p.margin)}%`}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="pl-5 font-bold">Total</TableCell>
                    <TableCell className="text-right font-bold">{d.property.total.events}</TableCell>
                    <TableCell className="text-right font-bold">{money(d.property.total.billed)}</TableCell>
                    <TableCell className="text-right font-bold">{money(d.property.total.due)}</TableCell>
                    <TableCell className="text-right font-bold">{money(d.property.total.cost)}</TableCell>
                    <TableCell className="text-right font-bold">{money(d.property.total.profit)}</TableCell>
                    <TableCell className="pr-5 text-right font-bold">{d.property.total.margin == null ? "—" : `${Math.round(d.property.total.margin)}%`}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
              </>
            )}
          </CardContent>
        </Card>
        <p className="text-meta text-muted-foreground">
          Shown apart from profit: owner&apos;s share recorded on these events {money(d.property.total.ownerShare)}, owner payouts due this month {money(d.ownerPayoutsDue)}, overheads due this month (rent, salaries, utilities) {money(d.overheads)}. Billed is before GST.
        </p>
      </section>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 border-t border-primary-foreground/25 py-2.5 ${strong ? "font-semibold" : ""}`}>
      <span className="opacity-90">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}
