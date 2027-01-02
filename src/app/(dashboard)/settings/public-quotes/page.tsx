import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { listPublicQuoteDrafts } from "@/actions/public-quotes-admin.actions";
import { PageHeader } from "@/components/layout/page-header";
import { Face, ListBody, ListCard, ListFooter, ListTab, ListTabs, SectionCard } from "@/components/ui/list-card";
import { EmptyState } from "@/components/ui/empty-state";
import { ArrowRight, FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  RowTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { LOOK_LINK, type LookTone } from "@/lib/ui/workspace-look";
import { formatINR } from "@/lib/utils";
import { INDIA_TZ } from "@/lib/india-time";

export const metadata: Metadata = { title: "Public Quotes — Veloria Grand" };

// Each status in plain words, with one of the design's pastel badge families.
const STATUS_LOOK: Record<string, { label: string; tone: LookTone }> = {
  DRAFT: { label: "Draft", tone: "grey" },
  PRICED: { label: "New quote", tone: "blue" },
  LINK_SENT: { label: "Pay link sent", tone: "gold" },
  PAID: { label: "Advance paid", tone: "teal" },
  CONVERTED: { label: "Converted", tone: "purple" },
  ABANDONED: { label: "Abandoned", tone: "red" },
};
const STATUS_ORDER = ["PRICED", "LINK_SENT", "PAID", "CONVERTED", "DRAFT", "ABANDONED"];
const statusLook = (status: string) =>
  STATUS_LOOK[status] ?? { label: status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, " "), tone: "grey" as const };

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: INDIA_TZ,
  });
}

export default async function PublicQuotesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!role || !hasPermission(role, "publicquotes:read")) {
    redirect("/not-authorized");
  }

  const res = await listPublicQuoteDrafts({ limit: 100 });
  const allRows = res.success ? res.data.data : [];

  // The status tabs narrow the rows already on the page (the latest 100); the
  // address keeps the choice. An unknown status shows everything.
  const sp = await searchParams;
  const asked = Array.isArray(sp.status) ? sp.status[0] : sp.status;
  const counts = new Map<string, number>();
  for (const r of allRows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const statuses = [
    ...STATUS_ORDER.filter((k) => counts.has(k)),
    ...[...counts.keys()].filter((k) => !STATUS_ORDER.includes(k)),
  ];
  const status = asked && counts.has(asked) ? asked : null;
  const rows = status ? allRows.filter((r) => r.status === status) : allRows;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Public Quotes"
        description="Qualify customer-built estimates and follow up on likely bookings."
      >
        {/* The design's link to the quotations list, for people who can open it. */}
        {hasPermission(role, "quotes:read") && (
          <Link href="/quotations" className={`${LOOK_LINK} min-h-10 text-[13.5px]`}>
            Quotations
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        )}
      </PageHeader>

      {!res.success ? (
        <SectionCard>
          <p className="py-6 text-center text-sm text-destructive">{res.error}</p>
        </SectionCard>
      ) : allRows.length === 0 ? (
        <SectionCard>
          <EmptyState
            icon={<FileText />}
            title="No public quotes yet"
            description="When a customer prices an event on the public quote builder (/configure), the estimate shows up here. Share that link to start collecting them."
          />
        </SectionCard>
      ) : (
        <ListCard>
          <ListTabs label="Public quotes by status">
            <ListTab href="/settings/public-quotes" active={!status} count={allRows.length}>
              All
            </ListTab>
            {statuses.map((k) => (
              <ListTab key={k} href={`/settings/public-quotes?status=${k}`} active={status === k} count={counts.get(k)}>
                {statusLook(k).label}
              </ListTab>
            ))}
          </ListTabs>
          <ListBody className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Event</TableHead>
                  <TableHead className="text-right">Grand total</TableHead>
                  <TableHead className="text-right">Advance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Open</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <RowTitle
                        lead={<Face name={r.customerName || "?"} seed={r.id} />}
                        sub={[r.customerPhone, r.customerEmail].filter(Boolean).join(" · ") || undefined}
                      >
                        {r.customerName || "No name given"}
                      </RowTitle>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-foreground">{r.occasion || "Event"}</div>
                      <div className="mt-[3px] text-[12px] text-muted-foreground">
                        {[
                          r.venueName,
                          r.guestCount ? `${r.guestCount} guests` : null,
                          r.eventDate ? fmtDate(r.eventDate) : null,
                          r.timeSlot,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.grandTotal > 0 ? <b>{formatINR(r.grandTotal)}</b> : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.advanceAmount > 0 ? formatINR(r.advanceAmount) : "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusLook(r.status).tone} dot>
                        {statusLook(r.status).label}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{fmtDate(r.createdAt)}</TableCell>
                    <TableCell className="space-x-3 whitespace-nowrap text-right">
                      {r.paymentLinkUrl && (
                        <a
                          href={r.paymentLinkUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={LOOK_LINK}
                        >
                          Pay link
                        </a>
                      )}
                      {r.invoiceId && (
                        <Link
                          href={`/invoices/${r.invoiceId}`}
                          className={LOOK_LINK}
                        >
                          Invoice
                        </Link>
                      )}
                      {r.leadId && (
                        <Link
                          href={`/leads/${r.leadId}`}
                          className={LOOK_LINK}
                        >
                          Lead
                        </Link>
                      )}
                      {r.salesQuotationId && (
                        <Link
                          href={`/quotations/${r.salesQuotationId}`}
                          className={LOOK_LINK}
                        >
                          Quotation
                        </Link>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ListBody>
          <ListFooter>
            {rows.length} {rows.length === 1 ? "quote" : "quotes"}
            {status ? ` · ${statusLook(status).label}` : ""}
          </ListFooter>
        </ListCard>
      )}
    </div>
  );
}
