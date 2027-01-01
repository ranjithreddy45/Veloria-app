import Link from "next/link";
import { redirect } from "next/navigation";
import { Landmark } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { loadMoneyDue } from "@/lib/finance-ops/server/money";
import { shortRupees } from "@/lib/finance-ops/checks";
import { dayLabel } from "@/lib/finance-ops/forecast";
import { CARD_LOOK } from "@/app/(dashboard)/finance/_lib/look";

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
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Money due on events"
        description={data.scope === "own" ? "Events at your properties that still owe money. Overdue first." : "Every event that still owes money. Overdue first."}
      />
      <Card className={CARD_LOOK}>
        <CardContent className="overflow-x-auto p-0">
          {data.events.length === 0 ? (
            <p className="p-5 text-body text-muted-foreground">Nothing is owed on your events.</p>
          ) : (
            <Table className="min-w-[560px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Event</TableHead>
                  <TableHead>Event day</TableHead>
                  <TableHead className="text-right">Still due</TableHead>
                  <TableHead className="pr-5 text-right">Overdue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.events.map((e) => (
                  <TableRow key={e.key}>
                    <TableCell className="pl-5">
                      <Link href={`/invoices/${e.invoiceId}`} className="font-medium underline-offset-4 hover:underline">
                        {e.name}
                      </Link>
                      <span className="block text-meta text-muted-foreground">
                        {e.venueName} · {e.invoiceNumber}
                        {e.nextDueKey ? ` · next due ${dayLabel(e.nextDueKey)}` : ""}
                      </span>
                    </TableCell>
                    <TableCell>{e.eventKey ? dayLabel(e.eventKey) : "No date"}</TableCell>
                    <TableCell className="text-right">{shortRupees(e.due)}</TableCell>
                    <TableCell className="pr-5 text-right">{e.overdue >= 1 ? <span className="font-semibold text-destructive">{shortRupees(e.overdue)} overdue</span> : "None"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
