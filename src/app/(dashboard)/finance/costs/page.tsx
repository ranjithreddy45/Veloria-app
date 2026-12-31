import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { sessionAllows } from "@/lib/permission-claims";
import { isStaffRole } from "@/lib/roles";
import { istDayKey } from "@/lib/crm/ist-month";
import { plural } from "@/lib/crm/sales-dashboard";
import { pickMonthKey, type CostLine } from "@/lib/finance/sales-margin";
import { loadMonthMargin, loadPackagesWithoutCost, type MonthMarginRow } from "@/lib/finance/sales-margin.server";
import { shortRupees } from "@/components/finance/collections-parts";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { Percent } from "lucide-react";
import { LineCostForm, PackageCostForm } from "./_components/cost-forms";
import { CARD_LOOK, HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata: Metadata = { title: "Costs & margin · Veloria Grand" };
export const dynamic = "force-dynamic";

// ============================================================
// Finance's Costs page: the margin on each booking closed in a month, the
// lines that still have no cost, and the catalogue packages with no vendor
// price. Filling a cost here is what makes the Sales dashboard's Margin tile
// cover every booking. Team only: Finance, Admins and Super Admins.
// ============================================================

const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const SOURCE: Record<NonNullable<CostLine["source"]>, string> = { finance: "Finance", frozen: "Frozen at approval", catalogue: "Catalogue" };

function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y!, m! - 1, 1)));
}
function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1 + by, 1)).toISOString().slice(0, 7);
}

export default async function FinanceCostsPage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const session = await auth();
  if (!session?.user) redirect("/sign-in");
  // Owner, 29 Dec 2026: the margin is transparent inside the team, so every
  // staff member may read this page. Recording a cost stays with Finance and
  // the Admins (not the read-only Auditor), the same rule the actions apply.
  if (!isStaffRole(session.user.role)) {
    return <EmptyState icon={<Percent className="size-5" />} title="For the Veloria Grand team only" description="What each booking costs the company, and its margin, are shown to the team, never to customers or partners." />;
  }
  const canEdit = sessionAllows(session, "finance:read") && session.user.role !== "AUDITOR";
  const raw = await searchParams;
  const today = istDayKey(new Date());
  const month = pickMonthKey(Array.isArray(raw.month) ? raw.month[0] : raw.month, today);
  const current = today.slice(0, 7);
  const [view, packages] = await Promise.all([loadMonthMargin(month), loadPackagesWithoutCost()]);
  const s = view.summary;
  const open = s.bookings - s.costed;
  const href = (m: string) => (m === current ? "/finance/costs" : `/finance/costs?month=${m}`);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        title="Costs & margin"
        description={`What each booking sold this month earns after what it costs the company. A line with no cost makes the booking's margin unknown; ${canEdit ? "record it here" : "Finance records it here"} and the Sales dashboard's Margin tile picks it up. The whole team can see this; customers never do.`}
      />

      <Card className={CARD_LOOK}>
        <CardContent className="space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[15.5px] font-bold leading-snug tracking-[-0.01em] text-foreground">{monthLabel(month)}</h2>
              <p className="text-body text-muted-foreground">
                {s.bookings === 0
                  ? "Nothing closed in this month."
                  : s.costed === 0
                    ? `${plural(s.bookings, "booking")} closed; none has a full cost yet.`
                    : `${shortRupees(s.margin)} margin, ${s.pct ?? 0}% of ${shortRupees(s.revenue)} before GST, on ${s.costed} of ${plural(s.bookings, "booking")}.${open > 0 ? ` ${plural(open, "booking")} still ${open === 1 ? "needs" : "need"} a cost.` : " Every booking is costed."}`}
              </p>
            </div>
            <div className={`flex gap-2 ${HEAD_BUTTONS}`}>
              <Button variant="outline" size="sm" asChild>
                <Link href={href(shiftMonth(month, -1))}>Month before</Link>
              </Button>
              {month < current && (
                <Button variant="outline" size="sm" asChild>
                  <Link href={href(shiftMonth(month, 1))}>Month after</Link>
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {packages.length > 0 && (
        <Card id="packages" className={CARD_LOOK}>
          <CardContent className="space-y-3 p-5">
            <div>
              <h2 className="text-[15.5px] font-bold leading-snug tracking-[-0.01em] text-foreground">Packages with no cost</h2>
              <p className="text-body text-muted-foreground">
                Active catalogue packages whose vendor price is blank.{canEdit ? " A price typed here costs every line that carries the package, on past quotes too, and is what new quotes freeze at approval." : " Finance fills these in; each one costs every booking that carries the package."}
              </p>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Package</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead className="text-right">Customer price</TableHead>
                  <TableHead className="text-right">On quotes</TableHead>
                  {canEdit && <TableHead>Cost per unit</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {packages.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <Link href={`/vendors/packages/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                        {p.name}
                      </Link>
                      <span className="ml-2 text-meta text-muted-foreground">{p.category}</span>
                    </TableCell>
                    <TableCell>{p.vendor}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {rupees(p.customerPrice)} <span className="text-meta text-muted-foreground">{p.priceUnit.replace("PER_", "per ").toLowerCase()}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{p.quotes}</TableCell>
                    {canEdit && (
                      <TableCell>
                        <PackageCostForm id={p.id} name={p.name} />
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card id="bookings" className={CARD_LOOK}>
        <CardContent className="space-y-5 p-5">
          <div>
            <h2 className="text-[15.5px] font-bold leading-snug tracking-[-0.01em] text-foreground">Bookings closed in {monthLabel(month)}</h2>
            <p className="text-body text-muted-foreground">Each lead once, in the month of its first payment, as the Sales dashboard counts them. Revenue is the quotation before GST. The ones with a line to cost come first.</p>
          </div>
          {view.rows.length === 0 ? (
            <p className="text-body text-muted-foreground">Nothing closed in this month.</p>
          ) : (
            view.rows.map((r) => <BookingBlock key={r.invoiceId} r={r} canEdit={canEdit} />)
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function BookingBlock({ r, canEdit }: { r: MonthMarginRow; canEdit: boolean }) {
  const quoteId = r.quoteId;
  const known = r.cost != null && r.margin != null;
  const missing = r.lines.filter((l) => l.cost == null).length;
  return (
    <div className="rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            {r.leadId ? (
              <Link href={`/leads/${r.leadId}`} className="font-semibold underline-offset-4 hover:underline">
                {r.name}
              </Link>
            ) : (
              <span className="font-semibold">{r.name}</span>
            )}
            {known ? <Badge variant="secondary">Costed</Badge> : <Badge variant="destructive">{r.why === "NO_QUOTE" ? "No quotation" : r.why === "NO_LINES" ? "No priced lines" : `${plural(missing, "line")} without a cost`}</Badge>}
          </div>
          <p className="text-meta text-muted-foreground">
            {r.owner ? `${r.owner} · ` : ""}closed {r.closedKey} · booking {shortRupees(r.value)} before GST
            {r.quoteNumber ? ` · ${r.quoteNumber}` : ""}
          </p>
        </div>
        <dl className="grid grid-cols-3 gap-4 text-right">
          <div>
            <dt className="text-meta text-muted-foreground">Revenue</dt>
            <dd className="tabular-nums font-medium">{rupees(r.revenue)}</dd>
          </div>
          <div>
            <dt className="text-meta text-muted-foreground">Cost</dt>
            <dd className="tabular-nums font-medium">{r.cost == null ? "—" : rupees(r.cost)}</dd>
          </div>
          <div>
            <dt className="text-meta text-muted-foreground">Margin</dt>
            <dd className={`tabular-nums font-semibold ${known && (r.margin ?? 0) < 0 ? "text-destructive" : ""}`}>
              {known ? `${rupees(r.margin!)} · ${r.revenue > 0 ? Math.round(((r.margin ?? 0) / r.revenue) * 100) : 0}%` : "Not known"}
            </dd>
          </div>
        </dl>
      </div>
      {r.lines.length > 0 && quoteId && (
        <Table className="mt-3">
          <TableHeader>
            <TableRow>
              <TableHead>Line</TableHead>
              <TableHead className="text-right">Customer pays</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              {canEdit && <TableHead>Record a cost</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.lines.map((l) => (
              <TableRow key={l.key} className={l.cost == null ? "bg-destructive/5" : undefined}>
                <TableCell>{l.label}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(l.amount)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {l.cost == null ? (
                    <span className="text-destructive">No cost</span>
                  ) : (
                    <>
                      {rupees(l.cost)} <span className="text-meta text-muted-foreground">{SOURCE[l.source!]}</span>
                    </>
                  )}
                </TableCell>
                {canEdit && (
                  <TableCell>
                    <LineCostForm quotationId={quoteId} lineKey={l.key} label={l.label} current={l.cost} recorded={l.source === "finance"} />
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
