"use client";

import Link from "next/link";
import { Target } from "lucide-react";

import { compactINR } from "@/app/(dashboard)/leads/_components/leads-stat-strip";
import type { TargetBoard as Board } from "@/lib/crm/sales-targets.server";
import type { TargetPlan } from "@/lib/crm/target-plan";
import { cn, formatINR } from "@/lib/utils";

const amount = (p: TargetPlan, n: number) => (p.unit === "value" ? compactINR(Math.round(n)) : `${Math.ceil(n).toLocaleString("en-IN")}`);
const exact = (p: TargetPlan, n: number) => (p.unit === "value" ? formatINR(Math.round(n)) : `${Math.ceil(n)} bookings`);

// Each figure opens the leads behind it (owner, 22 Dec 2026): "Achieved" the
// leads sold this month, each once by its first-ever payment (the leads list's
// "Sold this month", the same leads this board adds up), "Still to do" the open
// leads still to work.
const OPEN = "NEW,NOT_CONNECTED,CONTACT_NOT_CONNECTED,CONTACTED,QUALIFIED,PROPOSAL_SENT,NEGOTIATION";
/** `who` = a person's id, "team" for everyone, "mine" for the viewer's own. */
const achievedHref = (who: string) =>
  who === "team" ? "/leads?scope=all&show=advance" : who === "mine" ? "/leads?scope=mine&show=advance" : `/leads?scope=all&show=advance&owner=${encodeURIComponent(who)}`;
const openHref = (who: string) =>
  who === "team" ? `/leads?scope=all&status=${OPEN}` : who === "mine" ? `/leads?scope=mine&status=${OPEN}` : `/leads?scope=all&owner=${encodeURIComponent(who)}&status=${OPEN}`;

/** This month's sales target as work to do: how much to go, how much a day, and who is behind. */
export function TargetBoard({ board }: { board: Board }) {
  const { plan, team, head, people } = board;
  const title = !team || head?.isViewer ? `Your ${board.month} target` : `Team sales target, ${board.month}`;
  const who = team ? "team" : "mine";
  return (
    <section aria-label={title} className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
          <Target className="size-4.5 text-primary" aria-hidden />
          {title}
        </h2>
        {head && (
          <p className="text-detail text-muted-foreground">
            {head.isViewer ? "The whole sales team's target is yours" : <>Head of Sales: <span className="font-semibold text-foreground">{head.name}</span></>}
          </p>
        )}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-4">
        <Figure label="Achieved" value={amount(plan, plan.achieved)} note={`of ${amount(plan, plan.target)}${plan.unit === "value" ? ", without GST" : ""}`} title={exact(plan, plan.achieved)} href={achievedHref(who)} />
        <Figure label="Still to do" value={plan.toGo ? amount(plan, plan.toGo) : "Done"} note={plan.toGo ? `${100 - plan.pct}% of the target` : "Target reached"} title={exact(plan, plan.toGo)} strong href={openHref(who)} />
        <Figure
          href={openHref(who)}
          label="Needed every day"
          value={plan.toGo ? amount(plan, plan.perDay) : "–"}
          note={plan.daysLeft === 1 ? "Last day, today" : `${plan.daysLeft} days left, with today`}
          title={exact(plan, plan.perDay)}
        />
        {board.bookings && (
          <Figure href={openHref(who)} label="That is about" value={`${board.bookings.count.toLocaleString("en-IN")} ${board.bookings.count === 1 ? "booking" : "bookings"}`} note={`at ${compactINR(Math.round(board.bookings.each))}, this month's average`} />
        )}
      </dl>

      <div className="mt-4">
        <Bar plan={plan} className="h-2.5" />
        <p className="mt-1.5 text-detail text-muted-foreground">
          <Status plan={plan} /> {plan.behind > 0 && `To be on track it should be ${amount(plan, plan.expected)} by now.`}
        </p>
      </div>

      {people.length > 0 && (
        <div className="mt-4 overflow-x-auto border-t border-border pt-2">
          <table className="w-full text-body">
            <thead>
              <tr className="text-left text-meta text-muted-foreground">
                <th scope="col" className="py-1.5 pr-3 font-medium">Person</th>
                <th scope="col" className="whitespace-nowrap px-1.5 py-1.5 text-right sm:px-3 font-medium">Achieved</th>
                <th scope="col" className="hidden whitespace-nowrap px-1.5 py-1.5 text-right sm:px-3 font-medium sm:table-cell">Target</th>
                <th scope="col" className="whitespace-nowrap px-1.5 py-1.5 text-right sm:px-3 font-medium">Still to do</th>
                <th scope="col" className="whitespace-nowrap px-1.5 py-1.5 text-right sm:px-3 font-medium">Every day</th>
                <th scope="col" className="hidden w-[32%] py-1.5 pl-3 font-medium md:table-cell">Progress</th>
              </tr>
            </thead>
            <tbody>
              {/* The team's target is the Head of Sales's own, so they come first. */}
              {head && <PersonRow name={head.name} note="Head of Sales, whole team" plan={plan} who="team" lead />}
              {people.map((p) => (
                <PersonRow key={p.id} name={p.name} plan={p.plan} who={p.id} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-detail text-muted-foreground">
        A booking counts once, in the month its lead first pays an advance.{" "}
        {board.others > 0 && `${compactINR(Math.round(board.others))} of the total came from bookings of people without a target. `}
        {board.typed && "Some amounts start from a figure entered by hand; every booking closed after that is added. "}
        {team && (
          <Link href="/leads?scope=all&by=person" className="font-medium text-primary hover:underline">
            Change targets on the Leads page
          </Link>
        )}
      </p>
    </section>
  );
}

function PersonRow({ name, note, plan, who, lead }: { name: string; note?: string; plan: TargetPlan; who: string; lead?: boolean }) {
  const href = achievedHref(who);
  const open = openHref(who);
  return (
    <tr className={cn("border-t border-border/60", lead && "bg-primary/6 font-semibold")}>
      <th scope="row" className={cn("max-w-28 py-2 pr-1.5 text-left sm:max-w-56 sm:pr-3", lead ? "pl-2 font-bold" : "font-medium", lead && "rounded-l-lg")} title={name}>
        <Link href={href} className="flex items-center hover:underline">
          <span className={cn("min-w-0 sm:truncate", !lead && "truncate")}>{name}</span>
        </Link>
        {note && <span className="block text-meta font-normal text-muted-foreground">{note}</span>}
      </th>
      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums sm:px-3" title={exact(plan, plan.achieved)}>
        <Link href={href} className="hover:underline">{amount(plan, plan.achieved)}</Link>
      </td>
      <td className="hidden whitespace-nowrap px-1.5 py-2 text-right tabular-nums text-muted-foreground sm:table-cell sm:px-3">{amount(plan, plan.target)}</td>
      <td className="whitespace-nowrap px-1.5 py-2 text-right font-semibold tabular-nums sm:px-3" title={exact(plan, plan.toGo)}>
        <Link href={open} className="hover:underline">{plan.toGo ? amount(plan, plan.toGo) : "Done"}</Link>
      </td>
      <td className="whitespace-nowrap px-1.5 py-2 text-right tabular-nums sm:px-3" title={exact(plan, plan.perDay)}>
        <Link href={open} className="hover:underline">{plan.toGo ? amount(plan, plan.perDay) : "–"}</Link>
      </td>
      <td className={cn("hidden py-2 pl-3 md:table-cell", lead && "rounded-r-lg pr-2")}>
        <span className="flex items-center gap-3">
          <Bar plan={plan} className="h-1.5 min-w-16 flex-1" />
          <span className="w-32 shrink-0 text-detail"><Status plan={plan} /></span>
        </span>
      </td>
    </tr>
  );
}

function Figure({ label, value, note, title, strong, href }: { label: string; value: string; note: string; title?: string; strong?: boolean; href?: string }) {
  const body = (
    <>
      <dt className="text-meta text-muted-foreground">{label}</dt>
      <dd>
        <span title={title} className={cn("block whitespace-nowrap text-2xl font-bold tabular-nums leading-tight", strong && "text-primary")}>{value}</span>
        <span className="block text-detail text-muted-foreground">{note}</span>
      </dd>
    </>
  );
  return href ? (
    <Link href={href} className="group -m-1.5 block min-w-0 rounded-xl p-1.5 hover:bg-muted/50">
      {body}
    </Link>
  ) : (
    <div className="min-w-0">{body}</div>
  );
}

/** The filled part is what is done; the tick is where an even month would be today. */
function Bar({ plan, className }: { plan: TargetPlan; className?: string }) {
  return (
    <span role="img" aria-label={`${plan.pct}% of target`} className={cn("relative block rounded-full bg-primary/15", className)}>
      <span className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${Math.min(100, plan.pct)}%` }} />
      {plan.toGo > 0 && plan.expectedPct > 0 && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-foreground/60" style={{ left: `${plan.expectedPct}%` }} />}
    </span>
  );
}

function Status({ plan }: { plan: TargetPlan }) {
  if (plan.toGo === 0) return <span className="font-semibold text-success">{plan.pct > 100 ? `Done, ${plan.pct - 100}% over.` : "Done."}</span>;
  if (plan.behind > 0) return <span className="font-semibold text-destructive">{amount(plan, plan.behind)} behind.</span>;
  return <span className="font-semibold text-success">On track.</span>;
}
