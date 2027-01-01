import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { prisma } from "@/lib/prisma";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { canSeeMoney, loadMoney, VENDOR_BILL_DUE_DAYS, type MoneyData } from "@/lib/finance-ops/server/money";
import { FIVE_NUMBERS } from "@/lib/finance-ops/five-numbers";
import { istDayKey } from "@/lib/hr-ops/calendar";
import { CancelDueButton, CloseEventButton, CreditForm, DuePaymentForm, LinkPayoutForm, MarkPaidButton, SettingsForm, UnlinkPayoutButton } from "../_components/money-actions";
import { BackToGlance, bankSource, day, money, MoneyOff, monthTitle, NotForYou } from "../_components/money-bits";
import { CARD_LOOK } from "@/app/(dashboard)/finance/_lib/look";
import { SectionCard } from "@/components/ui/list-card";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";

export const dynamic = "force-dynamic";
export const metadata = { title: "Money records · Veloria Grand" };

const VIEWS = ["paid", "matched", "on-time", "profit", "close", "forecast", "events", "known-payments", "settings"] as const;
type View = (typeof VIEWS)[number];

const TITLE: Record<View, string> = {
  paid: FIVE_NUMBERS[0].label,
  matched: FIVE_NUMBERS[1].label,
  "on-time": FIVE_NUMBERS[2].label,
  profit: FIVE_NUMBERS[3].label,
  close: FIVE_NUMBERS[4].label,
  forecast: "Cash forecast",
  events: "Event profit, before owner share and overheads",
  "known-payments": "Payments due",
  settings: "Targets and warning level",
};

/** "OWNER_PAYOUT" → "Owner payout". */
const kindWord = (k: string) => {
  const w = k.replaceAll("_", " ").toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

const OUTCOME: Record<string, { text: string; bad?: boolean }> = {
  "on-time": { text: "On time" },
  "in-time": { text: "In time" },
  late: { text: "Late", bad: true },
  "not-due": { text: "Not due yet" },
  waiting: { text: "Waiting on someone else" },
  "left-out": { text: "Left out (no dated payment)" },
};

function Outcome({ o }: { o: string }) {
  const x = OUTCOME[o] ?? { text: o };
  return x.bad ? <span className="font-semibold text-destructive">{x.text}</span> : <span>{x.text}</span>;
}

export default async function MoneyRecordsPage({ params, searchParams }: { params: Promise<{ view: string }>; searchParams: Promise<{ month?: string; venue?: string }> }) {
  const { view: raw } = await params;
  if (!(VIEWS as readonly string[]).includes(raw)) notFound();
  const view = raw as View;
  const actor = await getFinActor();
  if (!actor) redirect("/sign-in");
  if (!(await financeOpsOn())) return <MoneyOff />;
  if (!canSeeMoney(actor)) return <NotForYou />;
  const sp = await searchParams;
  const d = await loadMoney(new Date(), { month: sp.month });

  return (
    <div className="space-y-6">
      <BackToGlance month={d.month} />
      <PageHeader eyebrow={monthTitle(d.month)} title={TITLE[view]} description={describe(view, d)} />
      {d.trial && ["paid", "matched", "on-time", "profit", "close"].includes(view) && <Badge variant="warning">Trial month: numbers shown, not used for ratings</Badge>}
      {view === "paid" && <Paid d={d} canRecord={actor.isFinance} />}
      {view === "matched" && <Matched d={d} />}
      {view === "on-time" && <OnTime d={d} />}
      {view === "profit" && <Profit d={d} canClose={actor.isFinance} />}
      {view === "close" && <Close d={d} />}
      {view === "forecast" && <ForecastView d={d} />}
      {view === "events" && <Events d={d} venue={sp.venue ?? null} canClose={actor.isFinance} />}
      {view === "known-payments" && <KnownPayments canEdit={actor.isFinance || actor.isMd} canPay={actor.isFinance} />}
      {view === "settings" &&
        (actor.isMd ? <SettingsForm targets={d.settings.targets} warningLevel={d.settings.warningLevel} /> : <p className="text-body text-muted-foreground">Only the MD changes targets and the warning level. Targets now: {Object.values(d.settings.targets).join(" / ")}; warning level {money(d.settings.warningLevel)}.</p>)}
    </div>
  );
}

function describe(view: View, d: MoneyData): string {
  const s = (k: string) => d.score.rows.find((r) => r.key === k);
  const line = (k: string) => {
    const r = s(k);
    return r && !r.leftOut ? `${r.done} of ${r.total} counted this month.` : "No records this month: its points are spread over the other numbers.";
  };
  switch (view) {
    case "paid":
      return `Events held this month that were fully paid 3 days before. Booked less than 3 days before: due at booking. Corporate credit approved by the MD: due on the credit date. An event allowed to run unpaid still counts as late. ${line("paid3d")}`;
    case "matched":
      return `Receipts matched to a bank or gateway entry by the end of the next working day (Sunday off). Razorpay receipts with a gateway payment id are their own gateway entry. A match recorded in the Daily close counts from the day it was recorded. ${line("matched")}`;
    case "on-time":
      return `Payments made by their due date. A vendor bill with no due date recorded is due ${VENDOR_BILL_DUE_DAYS} days after approval. Time spent waiting on Event Operations or the MD is not counted against Finance. ${line("onTime")}`;
    case "profit":
      return `Events closed with their final cost within 7 days. ${line("profit7d")}`;
    case "close":
      return "Last month's books closed in the ledger by the target day. Up to 2 days late earns half the points.";
    case "forecast":
      return "Bank balance from the latest imported statement, with money received and paid since its date; plus money due from events that paid an advance, minus approved and known payments. Money already overdue is left out.";
    case "events":
      return "Billed (before GST) minus vendor, food, staff and other direct cost. A vendor cost of 0 on a hall-only booking is correct. Owner's share and overheads are shown apart.";
    case "known-payments":
      // One quiet line, as in the owner's design. The rules that stood here
      // are the note under the lists (KnownPayments).
      return "Schedule rent, taxes, salaries, utilities and owner payouts in the cash forecast.";
    case "settings":
      return "Only the MD edits these. Points per number are fixed by the spec: 30, 20, 20, 15 and 15.";
  }
}

function Shell({ children, empty }: { children: React.ReactNode; empty?: string | false }) {
  return (
    <Card className={CARD_LOOK}>
      <CardContent className="overflow-x-auto p-0">{empty ? <p className="p-5 text-body text-muted-foreground">{empty}</p> : children}</CardContent>
    </Card>
  );
}

function Paid({ d, canRecord }: { d: MoneyData; canRecord: boolean }) {
  const rows = d.records.paid;
  return (
    <div className="space-y-6">
      <Shell empty={rows.length === 0 && "No events held this month yet."}>
        <Table className="min-w-[680px]">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Event</TableHead>
              <TableHead>Event day</TableHead>
              <TableHead>Due in full by</TableHead>
              <TableHead>Fully paid on</TableHead>
              <TableHead className="pr-5">Result</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="pl-5">
                  <Link href={`/invoices/${r.invoiceId}`} className="font-medium underline-offset-4 hover:underline">{r.name}</Link>
                  <span className="block text-meta text-muted-foreground">{r.venueName}{r.creditKey ? " · corporate credit" : ""}</span>
                </TableCell>
                <TableCell>{day(r.eventKey)}</TableCell>
                <TableCell>{day(r.dueKey)}</TableCell>
                <TableCell>{r.fullyPaidKey ? day(r.fullyPaidKey) : r.due >= 1 ? <span className="font-semibold text-destructive">{money(r.due)} unpaid</span> : "—"}</TableCell>
                <TableCell className="pr-5"><Outcome o={r.outcome} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Shell>
      {canRecord && (
        <Card className={CARD_LOOK}>
          <CardContent className="space-y-3 p-5">
            <h2 className="text-body font-semibold">Corporate purchase order with credit</h2>
            <p className="text-meta text-muted-foreground">Finance records the PO and the credit date. It counts once the MD approves it, for the chasing and for this number.</p>
            <CreditForm events={d.owing.map((r) => ({ invoiceId: r.invoiceId, name: `${r.name} · ${day(r.eventKey)}` }))} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Matched({ d }: { d: MoneyData }) {
  const rows = [...d.records.matched].sort((a, b) => b.receiptKey.localeCompare(a.receiptKey));
  return (
    <Shell empty={rows.length === 0 && "No receipts recorded this month."}>
      <Table className="min-w-[640px]">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-5">Received</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead>How</TableHead>
            <TableHead>Match by</TableHead>
            <TableHead>Matched on</TableHead>
            <TableHead className="pr-5">Result</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="pl-5"><Link href={`/invoices/${r.invoiceId}`} className="underline-offset-4 hover:underline">{day(r.receiptKey)}</Link></TableCell>
              <TableCell className="text-right">{money(r.amount)}</TableCell>
              <TableCell>{r.method.replace("_", " ").toLowerCase()}</TableCell>
              <TableCell>{day(r.deadlineKey)}</TableCell>
              <TableCell>{r.matchedKey ? day(r.matchedKey) : "Not matched"}</TableCell>
              <TableCell className="pr-5"><Outcome o={r.outcome} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Shell>
  );
}

function OnTime({ d }: { d: MoneyData }) {
  const rows = d.records.onTime;
  return (
    <div className="space-y-3">
      <Shell empty={rows.length === 0 && "No payments fell due this month yet."}>
        <Table className="min-w-[720px]">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Payment</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Due</TableHead>
              <TableHead>Judged against</TableHead>
              <TableHead>Paid on</TableHead>
              <TableHead className="pr-5">Result</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="pl-5"><Link href={r.href} className="underline-offset-4 hover:underline">{r.label}</Link></TableCell>
                <TableCell className="text-right">{money(r.amount)}</TableCell>
                <TableCell>{day(r.dueKey)}</TableCell>
                <TableCell>{r.effectiveKey !== r.dueKey ? `${day(r.effectiveKey)} (waited on others)` : day(r.effectiveKey)}</TableCell>
                <TableCell>{r.paidKey ? day(r.paidKey) : "Not paid"}</TableCell>
                <TableCell className="pr-5"><Outcome o={r.outcome} />{r.waitingOn ? <span className="block text-meta text-muted-foreground">{r.waitingOn}</span> : null}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Shell>
      <Link href="/finance/money/known-payments" className="text-meta font-medium text-primary underline-offset-4 hover:underline">Add taxes, rent, salaries and owner payouts that fall due</Link>
    </div>
  );
}

function Profit({ d, canClose }: { d: MoneyData; canClose: boolean }) {
  const toClose = d.events.filter((e) => !e.closed);
  return (
    <div className="space-y-6">
      <Shell empty={d.records.profit7d.length === 0 && "No event's 7 days ended this month yet."}>
        <Table className="min-w-[560px]">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Event day</TableHead>
              <TableHead>7 days ended</TableHead>
              <TableHead>Closed on</TableHead>
              <TableHead className="pr-5">Result</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.records.profit7d.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="pl-5">{day(r.eventKey)}</TableCell>
                <TableCell>{day(r.endKey)}</TableCell>
                <TableCell>{r.closedKey ? day(r.closedKey) : "Not closed"}</TableCell>
                <TableCell className="pr-5"><Outcome o={r.outcome === "in-time" ? "on-time" : r.outcome} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Shell>
      <section className="space-y-2">
        <h2 className="text-body font-semibold">Events held this month, not closed yet: {toClose.length}</h2>
        <Shell empty={toClose.length === 0 && "Every event held this month is closed."}>
          <Table className="min-w-[560px]">
            <TableBody>
              {toClose.map((e) => (
                <TableRow key={e.key}>
                  <TableCell className="pl-5">{e.name}<span className="block text-meta text-muted-foreground">{e.venueName} · {day(e.eventKey)}</span></TableCell>
                  <TableCell className="text-right">Profit so far {money(e.profit)}</TableCell>
                  <TableCell className="pr-5 text-right">{canClose ? <CloseEventButton eventKey={e.key} unclear={e.unclear} /> : "Finance closes it"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Shell>
      </section>
    </div>
  );
}

function Close({ d }: { d: MoneyData }) {
  const c = d.records.closed;
  const o = c.outcome;
  return (
    <Card className={CARD_LOOK}>
      <CardContent className="space-y-2 p-5 text-body">
        <p>Month being closed: <b>{monthTitle(c.closingMonth)}</b></p>
        <p>Due by: <b>{day(o.dueKey)}</b></p>
        <p>Closed on: <b>{c.closedKey ? day(c.closedKey) : "Not closed yet"}</b></p>
        <p>
          Result:{" "}
          {o.state === "on-time" ? "On time, full points" : o.state === "half" ? <span className="font-semibold text-destructive">{o.daysLate} {o.daysLate === 1 ? "day" : "days"} late, half points</span> : o.state === "late" ? <span className="font-semibold text-destructive">Late, no points</span> : "Not due yet"}
        </p>
        <Link href="/finance" className="text-meta font-medium text-primary underline-offset-4 hover:underline">Close the month in the General Ledger</Link>
      </CardContent>
    </Card>
  );
}

function ForecastView({ d }: { d: MoneyData }) {
  const f = d.forecast;
  const lines = (title: string, items: typeof f.ins) => (
    <section className="space-y-2">
      <h2 className="text-body font-semibold">{title}: {money(items.reduce((n, l) => n + l.amount, 0))}</h2>
      <Shell empty={items.length === 0 && "Nothing."}>
        <Table className="min-w-[520px]">
          <TableBody>
            {items.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="pl-5 w-28">{day(l.key)}</TableCell>
                <TableCell>{l.href ? <Link href={l.href} className="underline-offset-4 hover:underline">{l.label}</Link> : l.label}</TableCell>
                <TableCell className="pr-5 text-right tabular-nums">{money(l.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Shell>
    </section>
  );
  return (
    <div className="space-y-6">
      <Card className={CARD_LOOK}>
        <CardContent className="grid gap-2 p-5 text-body sm:grid-cols-2">
          <p>Bank today: <b>{money(f.bank)}</b>{d.bank ? ` (${bankSource(d.bank).replace(/\.$/, "")})` : " — import a bank statement"}{d.bank && !d.bank.certain ? ". The last lines of that day do not add up: check the balance against the statement." : ""}</p>
          <p>Coming in by {day(f.endKey)}: <b>{money(f.comingIn)}</b></p>
          <p>Going out by {day(f.endKey)}: <b>{money(f.goingOut)}</b></p>
          <p>Left on {day(f.endKey)}: <b>{money(f.left)}</b></p>
          <p>Lowest day: <b>{f.lowest ? `${money(f.lowest.amount)} on ${day(f.lowest.key)}` : "Not known"}</b></p>
          <p>Warning level: <b>{money(f.warningLevel)}</b>{f.belowWarning ? <span className="font-semibold text-destructive"> · below it from {day(f.firstBelowKey)}</span> : null}</p>
        </CardContent>
      </Card>
      {lines("Coming in", f.ins)}
      {lines("Going out", f.outs)}
      {f.bank != null && (
        <section className="space-y-2">
          <h2 className="text-body font-semibold">Day by day</h2>
          <Shell>
            <Table className="min-w-[480px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Day</TableHead>
                  <TableHead className="text-right">In</TableHead>
                  <TableHead className="text-right">Out</TableHead>
                  <TableHead className="pr-5 text-right">Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {f.days.filter((x) => x.in || x.out || x.key === f.todayKey || x.key === f.endKey).map((x) => (
                  <TableRow key={x.key}>
                    <TableCell className="pl-5">{day(x.key)}</TableCell>
                    <TableCell className="text-right">{x.in ? money(x.in) : ""}</TableCell>
                    <TableCell className="text-right">{x.out ? money(x.out) : ""}</TableCell>
                    <TableCell className="pr-5 text-right">{x.balance != null && x.balance < f.warningLevel ? <span className="font-semibold text-destructive">{money(x.balance)} · below warning</span> : money(x.balance)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Shell>
        </section>
      )}
    </div>
  );
}

function Events({ d, venue, canClose }: { d: MoneyData; venue: string | null; canClose: boolean }) {
  const rows = venue ? d.events.filter((e) => e.venueId === venue) : d.events;
  return (
    <Shell empty={rows.length === 0 && "No events held in this month."}>
      <Table className="min-w-[960px]">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-5">Event</TableHead>
            <TableHead className="text-right">Billed</TableHead>
            <TableHead className="text-right">Vendor</TableHead>
            <TableHead className="text-right">Food</TableHead>
            <TableHead className="text-right">Staff</TableHead>
            <TableHead className="text-right">Other</TableHead>
            <TableHead className="text-right">Profit</TableHead>
            <TableHead className="text-right">Owner share</TableHead>
            <TableHead className="pr-5 text-right">Cost is</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((e) => (
            <TableRow key={e.key}>
              <TableCell className="pl-5">
                <Link href={`/invoices/${e.invoiceId}`} className="font-medium underline-offset-4 hover:underline">{e.name}</Link>
                <span className="block text-meta text-muted-foreground">{e.venueName} · {day(e.eventKey)}{e.due >= 1 ? ` · ${money(e.due)} still due` : ""}</span>
              </TableCell>
              <TableCell className="text-right">{money(e.billed)}</TableCell>
              <TableCell className="text-right">{money(e.vendor)}</TableCell>
              <TableCell className="text-right">{money(e.food)}</TableCell>
              <TableCell className="text-right">{money(e.staff)}</TableCell>
              <TableCell className="text-right">{money(e.other)}</TableCell>
              <TableCell className="text-right">{e.profit < 0 ? <span className="font-semibold text-destructive">{money(e.profit)} loss</span> : money(e.profit)}{e.margin != null ? <span className="block text-meta text-muted-foreground">{Math.round(e.margin)}%</span> : null}</TableCell>
              <TableCell className="text-right">{money(e.ownerShare)}</TableCell>
              <TableCell className="pr-5 text-right">{e.closed ? `Final (${day(e.closedKey)})` : canClose ? <CloseEventButton eventKey={e.key} unclear={e.unclear} /> : "Estimate"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Shell>
  );
}

/** Paid owner payouts from the last 120 days can still be linked. */
const recentPaidSince = (now: Date) => new Date(now.getTime() - 120 * 86_400_000);

async function KnownPayments({ canEdit, canPay }: { canEdit: boolean; canPay: boolean }) {
  const recentSince = recentPaidSince(new Date());
  const rows = await prisma.finDuePayment.findMany({ where: { cancelledAt: null }, orderBy: [{ paidAt: { sort: "desc", nulls: "first" } }, { dueDate: "asc" }], take: 300 });
  // Owner payouts recorded as due are paid by a real payout: Finance links the
  // two so the money is counted once (review fix 9).
  const linkedIds = rows.flatMap((r) => (r.payoutId ? [r.payoutId] : []));
  const ownerPayouts = await prisma.payout.findMany({
    where: { type: "OWNER_PAYOUT", OR: [{ status: { in: ["PENDING", "APPROVED"] } }, { status: "PAID", paidAt: { gte: recentSince } }, ...(linkedIds.length ? [{ id: { in: linkedIds } }] : [])] },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, amount: true, status: true, description: true, createdAt: true },
  });
  const payoutText = (p: (typeof ownerPayouts)[number]) => `${money(Number(p.amount))} · ${p.status.toLowerCase()} · ${p.description?.slice(0, 40) || p.createdAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}`;
  const payoutById = new Map(ownerPayouts.map((p) => [p.id, p]));
  const linkable = ownerPayouts.filter((p) => p.status !== "CANCELLED" && !linkedIds.includes(p.id)).map((p) => ({ id: p.id, label: payoutText(p), amount: Number(p.amount) }));
  const unpaid = rows.filter((r) => !r.paidAt);
  const paid = rows.filter((r) => r.paidAt).slice(0, 50);
  const todayKey = istDayKey(new Date());
  // The design's table: payment (its kind underneath), pay by, amount, status.
  // A payment still to pay also carries its buttons in a last column.
  const table = (list: typeof rows, pay: boolean) => (
    <Table className={pay ? "min-w-[760px]" : "min-w-[520px]"}>
      <TableHeader>
        <TableRow>
          <TableHead>Payment</TableHead>
          <TableHead>{pay ? "Pay by" : "Paid on"}</TableHead>
          <TableHead className="text-right">Amount</TableHead>
          <TableHead>Status</TableHead>
          {pay && <TableHead><span className="sr-only">Actions</span></TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.map((r) => {
          const dueKey = r.dueDate.toISOString().slice(0, 10);
          return (
            <TableRow key={r.id}>
              <TableCell>
                <span className={LOOK_ROW_NAME}>{r.label}</span>
                <span className={LOOK_ROW_SUB}>{kindWord(r.kind)}</span>
                {r.payoutId && (
                  <span className={LOOK_ROW_SUB}>
                    Paid by payout {payoutById.get(r.payoutId) ? payoutText(payoutById.get(r.payoutId)!) : ""}
                  </span>
                )}
              </TableCell>
              <TableCell>{pay ? day(dueKey) : r.paidAt!.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}</TableCell>
              <TableCell className="text-right tabular-nums"><b>{money(Number(r.amount))}</b></TableCell>
              <TableCell>
                {!pay ? <Badge variant="teal" dot>Paid</Badge> : dueKey < todayKey ? <Badge variant="red" dot>Overdue</Badge> : <Badge variant="gold" dot>Due</Badge>}
              </TableCell>
              {pay && (
                <TableCell className="text-right">
                  <span className="inline-flex flex-wrap justify-end gap-2">
                    {canPay && r.kind === "OWNER_PAYOUT" && (r.payoutId ? <UnlinkPayoutButton id={r.id} /> : <LinkPayoutForm id={r.id} options={linkable.filter((o) => o.amount === Number(r.amount))} />)}
                    {canPay && !r.payoutId && <MarkPaidButton id={r.id} today={todayKey} />}
                    {canEdit && <CancelDueButton id={r.id} />}
                  </span>
                </TableCell>
              )}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
  const unpaidTotal = unpaid.reduce((n, r) => n + Number(r.amount), 0);
  return (
    <div className="space-y-6">
      {canEdit && (
        <SectionCard title="Add a payment due" description="Rent, taxes, salaries, utilities and owner payouts that will go out.">
          <DuePaymentForm />
        </SectionCard>
      )}
      <SectionCard
        title="Still to pay"
        description={
          unpaid.some((r) => r.kind === "OWNER_PAYOUT" && !r.payoutId)
            ? "Once an owner payout is raised in Payouts, link it here. Until then the forecast counts both, so the cash shown is lower than it will be."
            : undefined
        }
        action={
          <span className="text-[12.5px] tabular-nums text-muted-foreground">
            {unpaid.length} {unpaid.length === 1 ? "payment" : "payments"}{unpaid.length > 0 ? ` · ${money(unpaidTotal)}` : ""}
          </span>
        }
        flush
      >
        {unpaid.length === 0 ? (
          <p className="px-[15px] py-8 text-center text-[13px] text-muted-foreground sm:px-[22px]">
            Nothing recorded as due.{canEdit ? " Add the next rent, tax or salary payment above so the cash forecast counts it." : ""}
          </p>
        ) : (
          <div className="overflow-x-auto">{table(unpaid, true)}</div>
        )}
      </SectionCard>
      {paid.length > 0 && (
        <SectionCard title="Paid" action={<span className="text-[12.5px] tabular-nums text-muted-foreground">Latest {paid.length}</span>} flush>
          <div className="overflow-x-auto">{table(paid, false)}</div>
        </SectionCard>
      )}
      {/* The rules, kept word for word from the old description under the title. */}
      <p className="max-w-[86ch] text-[12.5px] leading-relaxed text-muted-foreground">
        These payments feed the cash forecast and the paid-on-time number. For the on-time number, paid is the day it is marked and cannot be back-dated. The day it left the bank only keeps the bank figure right. A vendor bill&apos;s due date is set on the bill.
      </p>
    </div>
  );
}
