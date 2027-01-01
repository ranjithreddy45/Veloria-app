import Link from "next/link";
import { PlusIcon, ReceiptIndianRupeeIcon } from "lucide-react";
import { auth } from "@/../auth";
import { getInvoices, getInvoiceListTotals } from "@/actions/invoice.actions";
import { PageHeader } from "@/components/layout/page-header";
import { QuickActions, type QuickActionSpec } from "@/components/ui/quick-actions";
import { PageHelp } from "@/lib/page-help";
import { visibleActions } from "@/lib/permission-claims";
import { hasPermission } from "@/lib/permissions";
import { LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { formatINR } from "@/lib/utils";
import { bookingBalance, isIssuedInvoice } from "@/lib/finance/issued-invoices";
import { InvoicesView } from "./_components/invoices-view";
import { FullSearchForm } from "../payments/_components/full-search-form";
import { draftInvoiceRights } from "@/lib/payments/draft-invoice-access";
import type { InvoiceRow } from "./_components/invoices-table";

export const metadata = {
  title: "Invoices",
};

const num = (v: InvoiceRow["totalAmount"]): number =>
  Number(typeof v === "object" && v !== null ? v.toString() : v) || 0;

// The list loads this many of the newest invoices; older ones are reached with
// the full search (?q=), and the headline tiles are summed on the server.
const LIST_LIMIT = 500;

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const query = (q ?? "").trim().slice(0, 100);
  const [result, session, totalsResult] = await Promise.all([
    getInvoices({ limit: LIST_LIMIT, search: query || undefined }),
    auth(),
    getInvoiceListTotals(),
  ]);

  const invoices: InvoiceRow[] = result.success ? result.data?.data ?? [] : [];
  const matching = result.success ? result.data?.total ?? invoices.length : invoices.length;

  // Finance's shared rules (src/lib/finance/issued-invoices.ts), the ones the
  // booking page, the portal and the customer app use: invoiced counts billed
  // invoices (not an unsent draft or a void cancelled one), and outstanding is
  // the balance of invoices still owed, so a fully refunded invoice, whose
  // stored balanceDue is back to its total, is not outstanding.
  // Summed over every invoice on the server (getInvoiceListTotals, same rules);
  // the row sums below are only the fallback if that query fails.
  const billed = invoices.filter((i) => isIssuedInvoice(i.status));
  const t = totalsResult.success
    ? totalsResult.data
    : {
        totalInvoiced: billed.reduce((s, i) => s + num(i.totalAmount), 0),
        billedCount: billed.length,
        outstanding: bookingBalance(
          invoices.map((i) => ({ status: i.status, balanceDue: num(i.balanceDue) }))
        ).balanceDue,
        paid: invoices.reduce((s, i) => s + num(i.paidAmount), 0),
        overdueCount: invoices.filter((i) => i.status === "OVERDUE").length,
      };
  const { totalInvoiced, outstanding, paid, overdueCount, billedCount } = t;
  // Share of the billed money that has come in, for the "Received" tile.
  const collectedPct = totalInvoiced > 0 ? Math.min(100, Math.round((paid / totalInvoiced) * 100)) : null;

  // The page's one action: its create, gated on the permission createInvoice
  // enforces. Payments and bookings are reached from the sidebar.
  // createInvoice checks invoices:create against the static role matrix, so
  // that check is required too (`when`): a permission granted only through an
  // override would otherwise show a pill whose form fails on save.
  const actions = visibleActions<QuickActionSpec>(session, [
    {
      href: "/invoices/new",
      label: "New invoice",
      hint: "Bill a booking",
      permission: "invoices:create",
      when: hasPermission(session?.user?.role ?? "", "invoices:create"),
      primary: true,
    },
  ]);
  // The empty state offers "New invoice" under exactly the same decision as
  // the pill, so a role that cannot create invoices is never shown a create
  // button the pill would hide from it.
  const canCreateInvoices = actions.length > 0;
  // The "Received" tile opens Payments only for a person who may open that
  // page (the same route check the menu and middleware use).
  const canOpenPayments = visibleActions(session, [{ href: "/payments", label: "Payments" }]).length > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={
          <span>
            <span className="numeric">{matching}</span> invoice
            {matching === 1 ? "" : "s"}
          </span>
        }
        title="Invoices"
        help={<PageHelp id="invoices" />}
        description="Bill a booking, check its due date and record receipts against the balance."
        actions={<QuickActions actions={actions} />}
      />

      {(query || matching > invoices.length) && (
        <FullSearchForm
          action="/invoices"
          query={query}
          shown={invoices.length}
          total={matching}
          noun="invoices"
          placeholder="Invoice no. or customer"
        />
      )}

      {invoices.length === 0 && !query ? (
        <div className={`animate-rise-in animate-stagger-1 ${LOOK_CARD}`}>
          <EmptyState
            icon={<ReceiptIndianRupeeIcon className="size-6" />}
            title="No invoices yet"
            description={
              canCreateInvoices
                ? "Raise your first invoice to bill a client for a booking — or convert an accepted quotation. Payments you collect will be tracked against it here."
                : "An invoice bills a client for a booking. Invoices appear here once they are raised, with the payments collected against each one."
            }
            action={
              canCreateInvoices ? (
                <Link href="/invoices/new" className={LOOK_BUTTON_MAIN}>
                  <PlusIcon className="size-4" />
                  New invoice
                </Link>
              ) : undefined
            }
          />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 animate-rise-in animate-stagger-1">
            <StatTile
              label="Billed"
              value={<span className="numeric">{formatINR(totalInvoiced)}</span>}
              sub={`${billedCount} billed invoice${billedCount === 1 ? "" : "s"}`}
            />
            <StatTile
              label="Received"
              value={<span className="numeric">{formatINR(paid)}</span>}
              sub={collectedPct === null ? "Collected to date" : `${collectedPct}% collected`}
              href={canOpenPayments ? "/payments" : undefined}
            />
            <StatTile
              label="Outstanding"
              value={<span className="numeric">{formatINR(outstanding)}</span>}
              sub="Balance due across invoices"
              href="/collections"
            />
            <StatTile
              label="Overdue"
              value={overdueCount}
              sub={overdueCount === 1 ? "invoice past due" : "invoices past due"}
            />
          </div>

          <div className="animate-rise-in animate-stagger-2">
            <InvoicesView
              data={invoices}
              actions={{
                rights: draftInvoiceRights(session?.user?.role ?? "", session?.user?.id),
                canSend: hasPermission(session?.user?.role ?? "", "invoices:send"),
              }}
            />
          </div>
        </>
      )}
    </div>
  );
}
