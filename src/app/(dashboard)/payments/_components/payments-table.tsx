"use client";

import * as React from "react";
import Link from "next/link";
import { type ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import { DownloadIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DataTable,
  DataTableColumnHeader,
} from "@/components/shared/data-table";
import {
  FacetFilterRail,
  type FacetDef,
} from "@/components/shared/facet-filter-rail";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { ListTab, ListTabs } from "@/components/ui/list-card";
import { ReceiptIcon } from "lucide-react";
import { RowTitle } from "@/components/ui/table";
import { formatINR } from "@/lib/utils";
import { istWallClock } from "@/lib/india-time";
import { exportPayments } from "@/actions/export.actions";
import { toCSV, downloadCSV } from "@/lib/csv-export";
import { PaymentRowActions } from "./payment-row-actions";

// ============================================================
// Types
// ============================================================

type PaymentRow = {
  id: string;
  amount: number | string | { toString(): string };
  status: string;
  method: string;
  cancelPending?: boolean;
  transactionId?: string | null;
  receiptNumber?: string | null;
  paidAt?: Date | string | null;
  createdAt: Date | string;
  invoice: {
    id: string;
    invoiceNumber: string;
    totalAmount: number | string | { toString(): string };
    contact: {
      id: string;
      firstName: string;
      lastName: string;
      company?: string | null;
    };
  };
};

// ============================================================
// Format Helpers — StatusPill hue/label maps for status + method
// ============================================================

const STATUS_HUE: Record<string, Hue> = {
  COMPLETED: "emerald",
  PENDING: "amber",
  PROCESSING: "blue",
  FAILED: "red",
  REFUNDED: "violet",
  CANCELLED: "neutral",
};

const STATUS_LABEL: Record<string, string> = {
  COMPLETED: "Completed",
  PENDING: "Pending",
  PROCESSING: "Processing",
  FAILED: "Failed",
  REFUNDED: "Refunded",
  CANCELLED: "Cancelled",
};

const METHOD_HUE: Record<string, Hue> = {
  CASH: "emerald",
  BANK_TRANSFER: "blue",
  CHEQUE: "purple",
  UPI: "indigo",
  RAZORPAY: "cyan",
};

const METHOD_LABEL: Record<string, string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  UPI: "UPI",
  RAZORPAY: "Razorpay",
};

// ============================================================
// Columns
// ============================================================

function makeColumns(perms: {
  canCancel: boolean;
  isManager: boolean;
}): ColumnDef<PaymentRow, unknown>[] {
  return [
  {
    // The receipt and who paid, in one cell: the customer in bold over the
    // receipt number (and their company).
    accessorKey: "receiptNumber",
    meta: { label: "Receipt" },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Receipt" />
    ),
    cell: ({ row }) => {
      const c = row.original.invoice.contact;
      const receipt = row.original.receiptNumber || row.original.id.slice(0, 8);
      return (
        <RowTitle
          sub={
            <>
              <span className="numeric">{receipt}</span>
              {c.company ? ` · ${c.company}` : ""}
            </>
          }
        >
          {`${c.firstName} ${c.lastName}`.trim() || receipt}
        </RowTitle>
      );
    },
  },
  {
    accessorKey: "invoice",
    header: "Invoice",
    cell: ({ row }) => (
      <Link
        href={`/invoices/${row.original.invoice.id}`}
        className="numeric font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
      >
        {row.original.invoice.invoiceNumber}
      </Link>
    ),
  },
  {
    accessorKey: "paidAt",
    meta: { label: "Received" },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Received" />
    ),
    cell: ({ row }) => {
      const date = row.original.paidAt || row.original.createdAt;
      return (
        <span className="numeric whitespace-nowrap">
          {format(istWallClock(date), "dd MMM yyyy")}
        </span>
      );
    },
  },
  {
    accessorKey: "method",
    header: "Method",
    cell: ({ row }) => {
      const method = row.original.method;
      return (
        <StatusPill
          label={METHOD_LABEL[method] ?? method.replace(/_/g, " ")}
          hue={METHOD_HUE[method] ?? "neutral"}
          size="xs"
          noDot
        />
      );
    },
  },
  {
    accessorKey: "amount",
    header: ({ column }) => (
      <div className="flex justify-end">
        <DataTableColumnHeader column={column} title="Amount" />
      </div>
    ),
    cell: ({ row }) => (
      <div className="numeric text-right">
        <b>{formatINR(row.original.amount)}</b>
      </div>
    ),
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => {
      const status = row.original.status;
      return (
        <div className="flex items-center gap-1.5">
          <StatusPill
            label={STATUS_LABEL[status] ?? status}
            hue={STATUS_HUE[status] ?? "neutral"}
            size="xs"
          />
          {row.original.cancelPending && status !== "CANCELLED" && (
            <StatusPill label="Cancel pending" hue="amber" size="xs" noDot />
          )}
        </div>
      );
    },
  },
  {
    accessorKey: "transactionId",
    header: "Transaction ID",
    cell: ({ row }) => (
      <span className="numeric text-[12px] text-muted-foreground">
        {row.original.transactionId || "—"}
      </span>
    ),
  },
  {
    id: "actions",
    cell: ({ row }) => (
      <PaymentRowActions
        paymentId={row.original.id}
        invoiceId={row.original.invoice.id}
        status={row.original.status}
        cancelPending={!!row.original.cancelPending}
        canCancel={perms.canCancel}
        isManager={perms.isManager}
      />
    ),
  },
  ];
}

// ============================================================
// PaymentsTable Component
// ============================================================

interface PaymentsTableProps {
  data: PaymentRow[];
  canCancel?: boolean;
  isManager?: boolean;
}

function ExportButton() {
  const [loading, setLoading] = React.useState(false);

  async function handleExport() {
    setLoading(true);
    try {
      const result = await exportPayments();
      if (result.success) {
        const csv = toCSV(result.data.headers, result.data.rows);
        downloadCSV(`payments-${new Date().toISOString().split("T")[0]}.csv`, csv);
        toast.success("Payments exported successfully");
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to export payments");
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

// ============================================================
// Facets — Status + Method (live counts derived by the rail)
// ============================================================

const PAYMENT_FACETS: FacetDef<PaymentRow>[] = [
  {
    key: "status",
    label: "Status",
    get: (p) => p.status,
    format: (v) => STATUS_LABEL[v] ?? v,
  },
  {
    key: "method",
    label: "Method",
    get: (p) => p.method,
    format: (v) => METHOD_LABEL[v] ?? v.replace(/_/g, " "),
  },
];

// The tab row of the list card. The rarer statuses stay under "Filter by".
const TABS = [
  { key: "ALL", label: "All" },
  { key: "COMPLETED", label: "Completed" },
  { key: "PENDING", label: "Pending" },
  { key: "FAILED", label: "Failed" },
  { key: "REFUNDED", label: "Refunded" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export function PaymentsTable({ data, canCancel = false, isManager = false }: PaymentsTableProps) {
  const [faceted, setFaceted] = React.useState<PaymentRow[]>(data);
  const [tab, setTab] = React.useState<TabKey>("ALL");
  const columns = React.useMemo(
    () => makeColumns({ canCancel, isManager }),
    [canCancel, isManager],
  );

  React.useEffect(() => setFaceted(data), [data]);

  const counts = React.useMemo(() => {
    const byStatus = new Map<string, number>();
    for (const p of data) byStatus.set(p.status, (byStatus.get(p.status) ?? 0) + 1);
    return byStatus;
  }, [data]);
  const inTab = React.useMemo(
    () => (tab === "ALL" ? data : data.filter((p) => p.status === tab)),
    [data, tab],
  );

  // One list card: tabs, then search and filters, then the rows. With nothing
  // to show the tabs and filters stay, so the choice can be undone.
  return (
    <DataTable
      columns={columns}
      data={faceted}
      searchKey="receiptNumber"
      searchFields={(p) => [
        p.receiptNumber,
        p.transactionId,
        p.invoice.invoiceNumber,
        `${p.invoice.contact.firstName} ${p.invoice.contact.lastName}`,
        p.invoice.contact.company,
      ]}
      searchPlaceholder="Find receipt, reference or customer"
      tabs={
        <ListTabs label="Payments by status">
          {TABS.map((t) => (
            <ListTab
              key={t.key}
              active={tab === t.key}
              count={t.key === "ALL" ? data.length : (counts.get(t.key) ?? 0)}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </ListTab>
          ))}
        </ListTabs>
      }
      toolbarStart={<FacetFilterRail items={inTab} facets={PAYMENT_FACETS} onChange={setFaceted} />}
      toolbarExtra={<ExportButton />}
      empty={
        <EmptyState
          icon={<ReceiptIcon className="size-5" />}
          title={data.length === 0 ? "No payments yet" : "No payments found"}
          description={
            data.length === 0
              ? "A payment shows here as soon as it is recorded on an invoice or paid online."
              : "No payments match the search, tab and filters. Clear the search or choose the All tab."
          }
        />
      }
    />
  );
}
