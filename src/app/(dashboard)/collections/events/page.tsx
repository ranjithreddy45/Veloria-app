import { redirect } from "next/navigation";
import { Landmark } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { ListBody, ListCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { loadMoneyDue } from "@/lib/finance-ops/server/money";
import { shortRupees } from "@/lib/finance-ops/checks";
import { dayLabel } from "@/lib/finance-ops/forecast";

export const metadata = { title: "Money due on events · Veloria Grand" };
export const dynamic = "force-dynamic";

// finance-ops (spec §7): property leads see money due on their own events
// only. No bank balance, forecast or payments here.
export default async function MoneyDueOnEventsPage() {
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  if (!user?.id) redirect("/sign-in");
  if (!(await financeOpsOn())) {
    return <EmptyState icon={<Landmark className="size-5" />} title="Finance controls are off" description="This list appears once Finance controls are switched on." />;
  }
  const data = await loadMoneyDue(user, await getFinActor(), new Date());
  if (!data) {
    return <EmptyState icon={<Landmark className="size-5" />} title="Not for your role" description="This list is for property leads, Finance and the MD." />;
  }
  const totalDue = data.events.reduce((n, e) => n + e.due, 0);
  const overdueEvents = data.events.filter((e) => e.overdue >= 1);
  const totalOverdue = overdueEvents.reduce((n, e) => n + e.overdue, 0);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Money due on events"
        description={data.scope === "own" ? "Events at your properties that still owe money. Overdue first." : "Follow up on event balances, oldest overdue first."}
      />
      {data.events.length > 0 && (
        <MetricStrip>
          <StatTile label="Events owing" value={data.events.length} sub={data.scope === "own" ? "At your properties" : "Every property"} />
          <StatTile label="Still due" value={shortRupees(totalDue)} sub="Across these events" />
          <StatTile
            label="Overdue"
            value={shortRupees(totalOverdue)}
            sub={overdueEvents.length === 0 ? "Nothing is late" : `${overdueEvents.length} ${overdueEvents.length === 1 ? "event" : "events"} late`}
          />
        </MetricStrip>
      )}
      <ListCard>
        {data.events.length === 0 ? (
          <EmptyState
            icon={<Landmark className="size-5" />}
            title="Nothing is owed"
            description={data.scope === "own" ? "Every event at your properties is paid up. New balances show here as soon as an invoice is raised." : "Every event is paid up. New balances show here as soon as an invoice is raised."}
          />
        ) : (
          <ListBody>
            <Table className="min-w-[620px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead>Event day</TableHead>
                  <TableHead>Overdue</TableHead>
                  <TableHead className="text-right">Still due</TableHead>
                  <TableHead className="w-[34px]">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.events.map((e) => (
                  <TableRow key={e.key}>
                    <TableCell>
                      <RowTitle
                        href={`/invoices/${e.invoiceId}`}
                        sub={`${e.venueName} · ${e.invoiceNumber}${e.nextDueKey ? ` · next due ${dayLabel(e.nextDueKey)}` : ""}`}
                      >
                        {e.name}
                      </RowTitle>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{e.eventKey ? dayLabel(e.eventKey) : "No date"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {e.overdue >= 1 ? (
                        <Badge variant="red" dot>{shortRupees(e.overdue)} overdue</Badge>
                      ) : (
                        <span className="text-muted-foreground">None</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      <b>{shortRupees(e.due)}</b>
                    </TableCell>
                    <TableRowChevron href={`/invoices/${e.invoiceId}`} label={`Open ${e.name}`} />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ListBody>
        )}
      </ListCard>
    </div>
  );
}
