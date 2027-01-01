import type { Metadata } from "next";
import Link from "next/link";
import { ArchiveRestoreIcon } from "lucide-react";
import { auth } from "@/../auth";
import { getSalesQuotations } from "@/actions/sales-quotation.actions";
import { PageHeader } from "@/components/layout/page-header";
import { QuickActions, type QuickActionSpec } from "@/components/ui/quick-actions";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { visibleActions } from "@/lib/permission-claims";
import { hasPermission } from "@/lib/permissions";
import { formatINR } from "@/lib/utils";
import { prisma } from "@/lib/prisma";
import { legacyReplacedQuoteNumbers, quotedValue } from "@/lib/sales/quote-revision";
import { SEPARATE_EVENT_NOTE_PREFIX } from "@/lib/sales/quote-duplicates";
import { QuotationsTable, type QuotationListRow } from "./_components/quotations-table";

export const metadata: Metadata = { title: "Quotations" };

export default async function QuotationsPage() {
  const [res, session] = await Promise.all([getSalesQuotations(), auth()]);
  const rows = (res.success ? (res.data as QuotationListRow[]) : []) ?? [];

  // KPIs derived from the loaded rows (visual-only — no extra fetch).
  const total = rows.length;
  const pending = rows.filter((r) => r.status === "PENDING_APPROVAL").length;
  // Only an approver gets the link to /approvals: for everyone else that page
  // lists nothing of theirs to review (getPendingQuoteApprovals needs quotes:approve).
  const canApprove = hasPermission(session?.user?.role ?? "", "quotes:approve");
  const accepted = rows.filter(
    (r) => (r.status === "APPROVED" || r.status === "SENT") && !r.supersededById
  ).length;
  // Quoted value counts each event ONCE (lib/sales/quote-revision.ts
  // quotedValue): only quotes actually issued to customers (approved, sent or
  // booked); a quote replaced by a newer version is out, including copies made
  // with "New version" before replacements were tracked (found through the
  // "<new> from <old>" note every copy carries); a Good-Better-Best set counts
  // one option. Summing every row used to show ₹10k + ₹10k = ₹20k for one event.
  const versionNotes = res.success
    ? await prisma.salesQuotationTransition
        .findMany({
          where: { fromStatus: null, note: { contains: " from VG-Q-" } },
          select: { note: true },
        })
        .then((t) => t.map((x) => x.note))
        .catch(() => [] as (string | null)[])
    : [];
  const legacyReplaced = legacyReplacedQuoteNumbers(
    versionNotes,
    new Map(rows.map((r) => [r.quoteNumber, r.status]))
  );
  // Quotes raised for a separate event on a lead that already had one count
  // on their own (their creation note says so, lib/sales/quote-duplicates.ts).
  const separateEventIds = new Set(
    res.success
      ? await prisma.salesQuotationTransition
          .findMany({
            where: { fromStatus: null, note: { startsWith: SEPARATE_EVENT_NOTE_PREFIX } },
            select: { quotationId: true },
          })
          .then((t) => t.map((x) => x.quotationId))
          .catch(() => [] as string[])
      : []
  );
  const { total: pipelineValue, count: quotedEvents } = quotedValue(
    rows.map((r) => ({ ...r, grandTotal: Number(r.grandTotal || 0) })),
    legacyReplaced,
    separateEventIds
  );

  // The page's one action: its create, shown only to someone who can save a
  // quotation (/quotations/new saves through createSalesQuotation, which
  // requires quotes:create). Booking from a quote goes through the quotation's
  // own Block-the-slot card, which applies the advance rule; Leads is a
  // sidebar destination. Neither is repeated here.
  // createSalesQuotation checks quotes:create against the static role matrix,
  // so that check is required too (`when`): a permission granted only through
  // an override would otherwise show a pill whose form fails on save.
  const actions = visibleActions<QuickActionSpec>(session, [
    {
      href: "/quotations/new",
      label: "New quotation",
      hint: "Price an event",
      primary: true,
      permission: "quotes:create",
      when: hasPermission(session?.user?.role ?? "", "quotes:create"),
    },
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quotations"
        description="Price the event, request manager approval and prepare the customer copy."
        actions={
          // One box that wraps: on a 390px phone the two buttons are wider
          // than the screen together, so "New quotation" drops to a second
          // row instead of running past the right gutter
          // (tests/e2e/header-geometry.spec.ts, the 390 walk).
          <div className="flex max-w-full flex-wrap items-center gap-2 sm:justify-end">
            {hasPermission(session?.user?.role ?? "", "quotes:delete") && (
              <Link href="/quotations/removed" className={`${LOOK_BUTTON} pointer-coarse:min-h-11`}>
                <ArchiveRestoreIcon className="size-4 text-muted-foreground" aria-hidden />
                Removed quotations
              </Link>
            )}
            <QuickActions actions={actions} />
          </div>
        }
      />

      {total > 0 && (
        <MetricStrip>
          <StatTile label="Quotations" value={total} sub="Built so far" />
          <StatTile
            label="Pending approval"
            value={pending}
            sub={canApprove ? (pending > 0 ? "Review now" : "Nothing waiting") : "Awaiting sign-off"}
            href={canApprove ? "/approvals" : undefined}
          />
          <StatTile label="Approved & sent" value={accepted} sub="Out with customers" />
          <StatTile
            label="Quoted value"
            value={formatINR(pipelineValue)}
            sub={`${quotedEvents} issued quote${quotedEvents === 1 ? "" : "s"} · latest versions only`}
          />
        </MetricStrip>
      )}

      <QuotationsTable rows={rows} />
    </div>
  );
}
