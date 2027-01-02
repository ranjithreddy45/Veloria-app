"use client";

import * as React from "react";
import Link from "next/link";
import { type ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import { EyeIcon, MoreHorizontalIcon, StoreIcon, WalletIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DataTable,
  DataTableColumnHeader,
} from "@/components/shared/data-table";
import { Badge } from "@/components/ui/badge";
import { Face } from "@/components/ui/list-card";
import { RowTitle } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { PAYOUT_TYPE_LABELS } from "@/lib/constants";
import { formatINR } from "@/lib/utils";
import { istWallClock } from "@/lib/india-time";

// ============================================================
// Types
// ============================================================

export type PayoutRow = {
  id: string;
  referenceNumber: string | null;
  amount: number;
  status: string;
  type: string;
  description: string | null;
  paidAt: string | null;
  createdAt: string;
  vendor: {
    id: string;
    name: string;
  } | null;
  booking: {
    id: string;
    bookingNumber: string;
    eventName: string;
  } | null;
};

// ============================================================
// Status presentation
// ============================================================

// The design's pastel badge families.
const PAYOUT_STATUS_TONE: Record<string, "gold" | "blue" | "teal" | "red"> = {
  PENDING: "gold",
  APPROVED: "blue",
  PAID: "teal",
  CANCELLED: "red",
};

const PAYOUT_STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  PAID: "Paid",
  CANCELLED: "Cancelled",
};

// ============================================================
// Columns Definition
// ============================================================

const columns: ColumnDef<PayoutRow, unknown>[] = [
  {
    // Who is paid, over the reference and the kind of payout (they were three
    // columns). Still keyed on the reference, which the search box reads.
    accessorKey: "referenceNumber",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Payout" />
    ),
    cell: ({ row }) => {
      const p = row.original;
      const kind = PAYOUT_TYPE_LABELS[p.type] || p.type;
      const payee = p.vendor?.name ?? kind;
      return (
        <RowTitle
          lead={<Face name={payee} />}
          href={`/payouts/${p.id}`}
          sub={
            <>
              <span className="numeric">{p.referenceNumber || p.id.slice(0, 8)}</span>
              {p.vendor ? ` · ${kind}` : ""}
            </>
          }
        >
          {payee}
        </RowTitle>
      );
    },
  },
  {
    id: "booking",
    header: "Booking",
    cell: ({ row }) => {
      const booking = row.original.booking;
      if (!booking) return <span className="text-muted-foreground">—</span>;
      return (
        <Link
          href={`/bookings/${booking.id}`}
          className="numeric text-detail underline-offset-4 hover:text-primary hover:underline"
        >
          {booking.bookingNumber}
        </Link>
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
      <div
        className={
          row.original.status === "PAID"
            ? "numeric text-right text-[13px] font-semibold text-success"
            : "numeric text-right text-[13px] font-semibold text-foreground"
        }
      >
        {formatINR(row.original.amount)}
      </div>
    ),
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => (
      <Badge variant={PAYOUT_STATUS_TONE[row.original.status] ?? "grey"} dot>
        {PAYOUT_STATUS_LABEL[row.original.status] ?? row.original.status}
      </Badge>
    ),
  },
  {
    accessorKey: "paidAt",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Paid at" />
    ),
    cell: ({ row }) => {
      const paidAt = row.original.paidAt;
      if (!paidAt) return <span className="text-muted-foreground">—</span>;
      return (
        <span className="numeric text-detail text-muted-foreground">
          {format(istWallClock(paidAt), "dd MMM yyyy")}
        </span>
      );
    },
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) => (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs" className="max-sm:size-10">
            <MoreHorizontalIcon className="size-4" />
            <span className="sr-only">Open menu</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/payouts/${row.original.id}`}>
              <EyeIcon className="mr-2 size-4" />
              View details
            </Link>
          </DropdownMenuItem>
          {row.original.vendor && (
            <DropdownMenuItem asChild>
              <Link href={`/vendors/${row.original.vendor.id}`}>
                <StoreIcon className="mr-2 size-4" />
                Open vendor
              </Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
];

// ============================================================
// PayoutTable Component
// ============================================================

interface PayoutTableProps {
  data: PayoutRow[];
  isFiltered?: boolean;
  /** The page's filters, straight after the search box. */
  toolbarStart?: React.ReactNode;
}

export function PayoutTable({ data, isFiltered, toolbarStart }: PayoutTableProps) {
  // Always the one list card, so the filters stay reachable when they have
  // emptied the list.
  return (
    <DataTable
      columns={columns}
      data={data}
      searchKey="referenceNumber"
      searchPlaceholder="Find by reference number"
      toolbarStart={toolbarStart}
      empty={
        <EmptyState
          icon={<WalletIcon className="size-5" />}
          title={isFiltered ? "No payouts match the current filters" : "No payouts yet"}
          description={
            isFiltered
              ? "Try clearing or widening the filters."
              : "Vendor payments, owner payouts and commissions show here once created. Use Create payout above to add the first one."
          }
        />
      }
    />
  );
}
