"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { type ColumnDef } from "@tanstack/react-table";
import { MoreHorizontalIcon, EyeIcon, PencilIcon, XCircleIcon, DownloadIcon, CalendarCheckIcon } from "lucide-react";
import { toast } from "sonner";

import { DataTable, DataTableColumnHeader } from "@/components/shared/data-table";
import {
  FacetFilterRail,
  type FacetDef,
} from "@/components/shared/facet-filter-rail";
import { StatusBadge } from "@/components/shared/status-badge";
import { RowTitle } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  BOOKING_STATUS_COLORS,
  TIME_SLOT_LABELS,
} from "@/lib/constants";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { cancelBooking } from "@/actions/booking.actions";
import { exportBookings } from "@/actions/export.actions";
import { toCSV, downloadCSV } from "@/lib/csv-export";
import { formatINR } from "@/lib/utils";
import { istWallClock } from "@/lib/india-time";

// ============================================================
// Types
// ============================================================

export interface BookingRow {
  id: string;
  bookingNumber: string;
  eventName: string;
  eventType: string;
  status: string;
  isExpiredHold?: boolean;
  date: Date | string;
  timeSlot: string;
  guestCount: number;
  totalAmount: unknown;
  venue: { id: string; name: string };
  contact: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  };
}

interface BookingsTableProps {
  data: BookingRow[];
  /** The tab row at the top of the list card. */
  tabs?: React.ReactNode;
}

// ============================================================
// BookingsTable Component
// ============================================================

// Pretty-print SCREAMING_SNAKE enum values (e.g. WEDDING_RECEPTION → Wedding
// Reception, ON_HOLD → On Hold).
function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

// Stable YYYY-MM key + human label for the Month facet, ordered most-recent
// first via the leading sort key embedded in the value.
function monthKey(date: Date | string): string | null {
  const d = istWallClock(date);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  if (!y || !m) return key;
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
  });
}

export function BookingsTable({ data, tabs }: BookingsTableProps) {
  const router = useRouter();
  const [cancellingId, setCancellingId] = React.useState<string | null>(null);
  // The row whose Cancel was clicked; the dialog confirms and takes a reason.
  const [cancelTarget, setCancelTarget] = React.useState<BookingRow | null>(null);
  const [cancelReason, setCancelReason] = React.useState("");
  // Same gates as the booking page: cancelling needs bookings:cancel (admins /
  // Finance), editing needs bookings:update and a booking that isn't closed.
  const { user: viewer } = useCurrentUser();
  const canCancel = !!viewer?.role && hasPermission(viewer.role, "bookings:cancel");
  const canUpdate = !!viewer?.role && hasPermission(viewer.role, "bookings:update");
  const [filtered, setFiltered] = React.useState<BookingRow[]>(data);

  // Keep the filtered view in sync when the parent supplies new rows.
  React.useEffect(() => {
    setFiltered(data);
  }, [data]);

  const facets = React.useMemo<FacetDef<BookingRow>[]>(
    () => [
      { key: "status", label: "Status", get: (b) => b.status, format: titleCase },
      { key: "venue", label: "Venue", get: (b) => b.venue?.name },
      {
        key: "eventType",
        label: "Event type",
        get: (b) => b.eventType,
        format: titleCase,
      },
      {
        key: "month",
        label: "Month",
        get: (b) => monthKey(b.date),
        format: monthLabel,
      },
    ],
    [],
  );

  async function handleCancel(bookingId: string) {
    setCancellingId(bookingId);
    try {
      const result = await cancelBooking(
        bookingId,
        cancelReason.trim() || "Cancelled from bookings list"
      );
      if (result.success) {
        toast.success("Booking cancelled successfully");
        setCancelTarget(null);
        setCancelReason("");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to cancel booking");
    } finally {
      setCancellingId(null);
    }
  }

  // The design's table: the event and its number in one cell, the date over
  // its slot, then hall, guests, value and status. Every fact the old table
  // had is still here; the booking number and event type moved to the first
  // cell's second line.
  const columns: ColumnDef<BookingRow, unknown>[] = [
    {
      accessorKey: "eventName",
      meta: { label: "Event" },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Event" />
      ),
      cell: ({ row }) => (
        <RowTitle
          href={`/bookings/${row.original.id}`}
          sub={`${row.original.bookingNumber} · ${titleCase(row.original.eventType)}`}
        >
          {row.original.eventName}
        </RowTitle>
      ),
    },
    {
      accessorKey: "date",
      meta: { label: "Date & slot" },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Date & slot" />
      ),
      cell: ({ row }) => (
        <span className="block leading-[1.4]">
          <b className="numeric block">{format(istWallClock(row.original.date), "dd MMM yyyy")}</b>
          <span className="mt-[3px] block text-[12px] text-muted-foreground">
            {TIME_SLOT_LABELS[row.original.timeSlot]?.split("(")[0]?.trim() ||
              row.original.timeSlot}
          </span>
        </span>
      ),
    },
    {
      accessorKey: "venue",
      header: "Venue",
      cell: ({ row }) => <span>{row.original.venue.name}</span>,
    },
    {
      accessorKey: "guestCount",
      meta: { label: "Guests" },
      header: ({ column }) => (
        <div className="flex justify-end">
          <DataTableColumnHeader column={column} title="Guests" />
        </div>
      ),
      cell: ({ row }) => (
        <div className="numeric text-right">{row.original.guestCount}</div>
      ),
    },
    {
      accessorKey: "totalAmount",
      meta: { label: "Value" },
      header: ({ column }) => (
        <div className="flex justify-end">
          <DataTableColumnHeader column={column} title="Value" />
        </div>
      ),
      cell: ({ row }) => (
        <div className="numeric text-right">
          <b>{formatINR(row.original.totalAmount)}</b>
        </div>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) =>
        row.original.isExpiredHold ? (
          // Past-dated hold: surface a derived "expired" badge (data unchanged).
          <StatusBadge
            status={row.original.status}
            colorMap={BOOKING_STATUS_COLORS}
            label="Hold — expired"
            className="border-red-200 bg-red-50 text-red-700"
          />
        ) : (
          <StatusBadge
            status={row.original.status}
            colorMap={BOOKING_STATUS_COLORS}
          />
        ),
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => {
        const booking = row.original;
        const isCancelling = cancellingId === booking.id;
        const isOpen = booking.status !== "CANCELLED" && booking.status !== "COMPLETED";

        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" disabled={isCancelling}>
                <MoreHorizontalIcon className="size-4" />
                <span className="sr-only">Actions</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem asChild>
                <Link href={`/bookings/${booking.id}`}>
                  <EyeIcon className="mr-2 size-4" />
                  View
                </Link>
              </DropdownMenuItem>
              {isOpen && canUpdate && (
                <DropdownMenuItem asChild>
                  <Link href={`/bookings/${booking.id}/edit`}>
                    <PencilIcon className="mr-2 size-4" />
                    Edit
                  </Link>
                </DropdownMenuItem>
              )}
              {isOpen && canCancel && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => {
                      setCancelReason("");
                      setCancelTarget(booking);
                    }}
                    disabled={isCancelling}
                  >
                    <XCircleIcon className="mr-2 size-4" />
                    Cancel
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];

  function ExportButton() {
    const [loading, setLoading] = React.useState(false);

    async function handleExport() {
      setLoading(true);
      try {
        const result = await exportBookings();
        if (result.success) {
          const csv = toCSV(result.data.headers, result.data.rows);
          downloadCSV(`bookings-${new Date().toISOString().split("T")[0]}.csv`, csv);
          toast.success("Bookings exported successfully");
        } else {
          toast.error(result.error);
        }
      } catch {
        toast.error("Failed to export bookings");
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

  return (
    <>
      <DataTable
        columns={columns}
        data={filtered}
        searchKey="eventName"
        searchPlaceholder="Find an event, number or client"
        searchFields={(b) => [
          b.eventName,
          b.bookingNumber,
          b.venue?.name,
          `${b.contact?.firstName ?? ""} ${b.contact?.lastName ?? ""}`,
          b.contact?.phone,
        ]}
        tabs={tabs}
        toolbarStart={<FacetFilterRail items={data} facets={facets} onChange={setFiltered} />}
        toolbarExtra={<ExportButton />}
        empty={
          <EmptyState
            icon={<CalendarCheckIcon className="size-6" />}
            title={data.length === 0 ? "No bookings yet" : "No booking matches"}
            description={
              data.length === 0
                ? "A booking holds a hall, a date and a slot for a client. Use New booking above to add the first one."
                : "Try another tab, clear the filters or search for a different name."
            }
            className="py-8"
          />
        }
      />

      <Dialog
        open={!!cancelTarget}
        onOpenChange={(open) => {
          if (!open && !cancellingId) setCancelTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel booking</DialogTitle>
            <DialogDescription>
              {cancelTarget
                ? `Cancel ${cancelTarget.bookingNumber} — ${cancelTarget.eventName}? This action cannot be undone.`
                : "Are you sure you want to cancel this booking? This action cannot be undone."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Label htmlFor="list-cancel-reason">Reason (optional)</Label>
            <Textarea
              id="list-cancel-reason"
              placeholder="Enter cancellation reason..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setCancelTarget(null)}
              disabled={!!cancellingId}
            >
              Keep booking
            </Button>
            <Button
              variant="destructive"
              onClick={() => cancelTarget && handleCancel(cancelTarget.id)}
              disabled={!!cancellingId}
            >
              {cancellingId ? "Cancelling..." : "Cancel booking"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
