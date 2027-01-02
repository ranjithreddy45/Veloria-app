"use client";

import * as React from "react";
import Link from "next/link";
import { type ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import { istTodayKey, istWallClock } from "@/lib/india-time";
import {
  MoreHorizontalIcon,
  EyeIcon,
  PencilIcon,
  SendIcon,
  Trash2Icon,
  DownloadIcon,
  FileTextIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DataTable,
  DataTableColumnHeader,
} from "@/components/shared/data-table";
import { RowOpen, RowTitle } from "@/components/ui/table";
import { formatINR } from "@/lib/utils";
import { invoicePresentation } from "@/lib/finance/invoice-presentation";
import { formatEventDay } from "@/lib/finance/event-day";
import { sendInvoice, deleteInvoice } from "@/actions/invoice.actions";
import { exportInvoices } from "@/actions/export.actions";
import { toCSV, downloadCSV } from "@/lib/csv-export";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { mayDeleteDraft, mayEditDraft, type DraftInvoiceRights } from "@/lib/payments/draft-invoice-access";

// ============================================================
// Types
// ============================================================

export type InvoiceRow = {
  id: string;
  invoiceNumber: string;
  status: string;
  /** Who raised it: a Sales rep may edit or delete only their own drafts. */
  createdById?: string | null;
  issueDate: Date | string;
  dueDate: Date | string;
  /** The event's day ("YYYY-MM-DD"): the booking's date, else the quotation's event date. */
  eventDate?: string | null;
  totalAmount: number | string | { toString(): string };
  paidAmount: number | string | { toString(): string };
  balanceDue: number | string | { toString(): string };
  contact: {
    id: string;
    firstName: string;
    lastName: string;
    company?: string | null;
  };
  booking?: {
    id: string;
    bookingNumber: string;
    eventName: string;
  } | null;
};

// ============================================================
// Status presentation
// ============================================================

const INVOICE_STATUS_HUE: Record<string, Hue> = {
  DRAFT: "slate",
  SENT: "blue",
  PARTIALLY_PAID: "amber",
  PAID: "emerald",
  OVERDUE: "rose",
  CANCELLED: "neutral",
  REFUNDED: "violet",
};

const INVOICE_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  PARTIALLY_PAID: "Partially paid",
  PAID: "Paid",
  OVERDUE: "Overdue",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
};

// ============================================================
// Columns
// ============================================================

/** What the viewer may do from the row menu, worked out on the server. */
export interface InvoiceRowActions {
  rights: DraftInvoiceRights;
  canSend: boolean;
}

const NO_ACTIONS: InvoiceRowActions = {
  rights: { userId: null, updateAny: false, deleteAny: false, createOwn: false },
  canSend: false,
};

function useColumns({ rights, canSend }: InvoiceRowActions): ColumnDef<InvoiceRow, unknown>[] {
  const router = useRouter();

  const handleSend = async (id: string) => {
    const result = await sendInvoice(id);
    if (result.success) {
      toast.success("Invoice sent successfully");
      router.refresh();
    } else {
      toast.error(result.error || "Failed to send invoice");
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this draft invoice?")) return;
    const result = await deleteInvoice(id);
    if (result.success) {
      toast.success("Invoice deleted");
      router.refresh();
    } else {
      toast.error(result.error || "Failed to delete invoice");
    }
  };

  return [
    {
      // The invoice and who it bills, in one cell: the customer in bold over
      // the invoice number (and their company).
      accessorKey: "invoiceNumber",
      meta: { label: "Invoice" },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Invoice" />
      ),
      cell: ({ row }) => {
        const c = row.original.contact;
        return (
          <RowTitle
            href={`/invoices/${row.original.id}`}
            sub={
              <>
                <span className="numeric">{row.original.invoiceNumber}</span>
                {c.company ? ` · ${c.company}` : ""}
              </>
            }
          >
            {`${c.firstName} ${c.lastName}`.trim() || row.original.invoiceNumber}
          </RowTitle>
        );
      },
    },
    {
      accessorKey: "booking",
      header: "Booking",
      cell: ({ row }) => {
        const b = row.original.booking;
        if (!b) return <span className="text-muted-foreground">—</span>;
        return (
          <div className="min-w-0">
            <div className="numeric">{b.bookingNumber}</div>
            <div className="truncate text-[12px] text-muted-foreground">
              {b.eventName}
            </div>
          </div>
        );
      },
    },
    {
      // Match an invoice to its event at a glance (Finance, 17 Dec 2026).
      id: "eventDate",
      accessorFn: (r) => r.eventDate ?? "",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Event date" />
      ),
      cell: ({ row }) => (
        <span className="numeric whitespace-nowrap">
          {formatEventDay(row.original.eventDate) ?? <span className="text-muted-foreground">—</span>}
        </span>
      ),
    },
    {
      accessorKey: "issueDate",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Issue date" />
      ),
      cell: ({ row }) => (
        <span className="numeric whitespace-nowrap">
          {row.original.issueDate
            ? format(istWallClock(row.original.issueDate), "dd MMM yyyy")
            : "—"}
        </span>
      ),
    },
    {
      accessorKey: "dueDate",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Due date" />
      ),
      cell: ({ row }) => (
        <span className="numeric whitespace-nowrap">
          {row.original.dueDate
            ? format(istWallClock(row.original.dueDate), "dd MMM yyyy")
            : "—"}
        </span>
      ),
    },
    {
      accessorKey: "totalAmount",
      // The same word on the phone card and in the Columns menu as the heading.
      meta: { label: "Billed" },
      header: ({ column }) => (
        <div className="flex justify-end">
          <DataTableColumnHeader column={column} title="Billed" />
        </div>
      ),
      cell: ({ row }) => (
        <div className="numeric text-right">{formatINR(row.original.totalAmount)}</div>
      ),
    },
    {
      accessorKey: "paidAmount",
      meta: { label: "Received" },
      header: () => <div className="text-right">Received</div>,
      cell: ({ row }) => {
        const paid = Number(row.original.paidAmount?.toString() ?? 0);
        return (
          <div
            className={paid > 0 ? "numeric text-right" : "numeric text-right text-muted-foreground"}
          >
            {formatINR(row.original.paidAmount)}
          </div>
        );
      },
    },
    {
      accessorKey: "balanceDue",
      meta: { label: "Balance" },
      header: () => <div className="text-right">Balance</div>,
      cell: ({ row }) => {
        // What is still owed (finance's owed rule), or why nothing is: a fully
        // refunded invoice's stored balanceDue is back to its total, so it is
        // never shown as a balance (src/lib/finance/invoice-presentation.ts).
        const view = invoicePresentation({
          status: row.original.status,
          balanceDue: Number(row.original.balanceDue?.toString() ?? 0),
        });
        return (
          <div
            className={view.tone === "due" ? "numeric text-right" : "numeric text-right text-muted-foreground"}
          >
            {view.tone === "due" ? <b>{view.balanceLabel}</b> : view.balanceLabel}
          </div>
        );
      },
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => {
        const status = row.original.status;
        return (
          <StatusPill
            label={INVOICE_STATUS_LABEL[status] ?? status.replace(/_/g, " ")}
            hue={INVOICE_STATUS_HUE[status] ?? "neutral"}
          />
        );
      },
    },
    {
      id: "actions",
      cell: ({ row }) => {
        const invoice = row.original;
        const canEdit = mayEditDraft(rights, invoice);
        const canDelete = mayDeleteDraft(rights, invoice);
        const canSendThis = canSend && invoice.status === "DRAFT";
        return (
          <div className="flex items-center justify-end gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs">
                <MoreHorizontalIcon className="size-4" />
                <span className="sr-only">Open menu</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link href={`/invoices/${invoice.id}`}>
                  <EyeIcon className="mr-2 size-4" />
                  View
                </Link>
              </DropdownMenuItem>
              {canEdit && (
                <DropdownMenuItem asChild>
                  <Link href={`/invoices/${invoice.id}/edit`}>
                    <PencilIcon className="mr-2 size-4" />
                    Edit
                  </Link>
                </DropdownMenuItem>
              )}
              {canSendThis && (
                <DropdownMenuItem onClick={() => handleSend(invoice.id)}>
                  <SendIcon className="mr-2 size-4" />
                  Send invoice
                </DropdownMenuItem>
              )}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => handleDelete(invoice.id)}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2Icon className="mr-2 size-4" />
                    Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <RowOpen
            href={`/invoices/${invoice.id}`}
            label={`Open invoice ${invoice.invoiceNumber}`}
            className="max-md:hidden"
          />
          </div>
        );
      },
    },
  ];
}

// ============================================================
// InvoicesTable Component
// ============================================================

interface InvoicesTableProps {
  data: InvoiceRow[];
  actions?: InvoiceRowActions;
  /** The tab row at the top of the list card. */
  tabs?: React.ReactNode;
  /** The page's filters, straight after the search box. */
  toolbarStart?: React.ReactNode;
}

function ExportButton() {
  const [loading, setLoading] = React.useState(false);

  async function handleExport() {
    setLoading(true);
    try {
      const result = await exportInvoices();
      if (result.success) {
        const csv = toCSV(result.data.headers, result.data.rows);
        downloadCSV(`invoices-${istTodayKey()}.csv`, csv);
        toast.success("Invoices exported successfully");
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to export invoices");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={handleExport} disabled={loading}>
      <DownloadIcon className="mr-2 size-4" />
      {loading ? "Exporting..." : "Export CSV"}
    </Button>
  );
}

export function InvoicesTable({ data, actions = NO_ACTIONS, tabs, toolbarStart }: InvoicesTableProps) {
  const columns = useColumns(actions);

  // Always the one list card: with nothing to show, the tabs and filters stay
  // where they are so the choice that emptied the list can be undone.
  return (
    <DataTable
      columns={columns}
      data={data}
      searchKey="invoiceNumber"
      searchFields={(inv) => [
        inv.invoiceNumber,
        `${inv.contact.firstName} ${inv.contact.lastName}`,
        inv.contact.company,
        inv.booking?.bookingNumber,
        inv.booking?.eventName,
      ]}
      searchPlaceholder="Find invoice, customer or event"
      tabs={tabs}
      toolbarStart={toolbarStart}
      toolbarExtra={<ExportButton />}
      empty={
        <EmptyState
          icon={<FileTextIcon className="size-5" />}
          title="No invoices found"
          description="No invoices match the search, tab and filters. Clear the search or choose the All tab to see every invoice."
        />
      }
    />
  );
}
