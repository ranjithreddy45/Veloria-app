"use client";

import * as React from "react";
import { useCancelTimerOnLeave } from "@/hooks/use-cancel-timer-on-leave";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  BanknoteIcon,
  CalendarIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  HandCoinsIcon,
  ShieldAlertIcon,
  HistoryIcon,
  Loader2Icon,
  SearchIcon,
  UserIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import {
  VENDOR_PAYMENT_STATUS_HUE,
  VENDOR_PAYMENT_STATUS_LABEL,
  type VendorPaymentStatus,
} from "@/lib/finance/vendor-payment-status";
import { VENDOR_PAYMENT_MODE_LABEL } from "@/lib/finance/vendor-payables-plan";
import {
  recordVendorPayment,
  type VendorPaymentEventGroup,
  type VendorPaymentRow,
  type VendorPaymentsData,
} from "@/actions/vendor-payments.actions";
import { approveVendorBill } from "@/actions/vendor-bill.actions";
import { RefreshQuoteVendorBillsButton } from "./refresh-quote-vendor-bills-button";
import {
  PaymentDetailsFields,
  ViewProofButton,
  emptyPaymentDetails,
  paymentDetailsError,
  type PaymentDetailsValue,
} from "../../_components/payment-details-fields";

// ============================================================
// Formatting
// ============================================================

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const money = (n: number) => inr.format(n).replace(/\.00$/, "");
const dateLabel = (key: string | null) =>
  key ? new Date(`${key}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "Date not set";

type Filters = { status: string; month: string; vendor: string; q: string };

const CHIPS: { value: "ALL" | "PENDING" | "PARTIAL" | "FULL"; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "PENDING", label: VENDOR_PAYMENT_STATUS_LABEL.PENDING },
  { value: "PARTIAL", label: VENDOR_PAYMENT_STATUS_LABEL.PARTIAL },
  { value: "FULL", label: VENDOR_PAYMENT_STATUS_LABEL.FULL },
];

const CHIP_ACTIVE: Record<string, string> = {
  ALL: "bg-primary text-primary-foreground border-primary shadow-card",
  PENDING: "bg-amber-500 text-white border-amber-500 shadow-card",
  PARTIAL: "bg-sky-500 text-white border-sky-500 shadow-card",
  FULL: "bg-emerald-500 text-white border-emerald-500 shadow-card",
};

function StatusBadge({ status }: { status: VendorPaymentStatus }) {
  return <StatusPill label={VENDOR_PAYMENT_STATUS_LABEL[status]} hue={VENDOR_PAYMENT_STATUS_HUE[status]} size="xs" />;
}

function RowStatus({ row }: { row: VendorPaymentRow }) {
  if (row.bookingCancelled) return <StatusPill label="Booking cancelled" hue="rose" size="xs" />;
  if (row.billStatus === "DRAFT") return <StatusPill label="Needs approval" hue="slate" size="xs" />;
  return <StatusBadge status={row.status} />;
}

/** Who is signed in — the person who approved a bill can't also record its payment. */
type Viewer = { id: string; isSuperAdmin: boolean };
const approvedByViewer = (row: VendorPaymentRow, viewer: Viewer) => !!row.approvedById && row.approvedById === viewer.id && !viewer.isSuperAdmin;

// ============================================================
// View
// ============================================================

export function VendorPaymentsView({
  groups,
  totals,
  vendors,
  truncated,
  canRecord,
  currentUserId = "",
  isSuperAdmin = false,
  filters,
}: {
  groups: VendorPaymentEventGroup[];
  totals: VendorPaymentsData["totals"];
  vendors: { id: string; name: string }[];
  truncated: boolean;
  canRecord: boolean;
  currentUserId?: string;
  isSuperAdmin?: boolean;
  filters: Filters;
}) {
  const viewer = React.useMemo<Viewer>(() => ({ id: currentUserId, isSuperAdmin }), [currentUserId, isSuperAdmin]);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [navPending, startNav] = React.useTransition();
  const [search, setSearch] = React.useState(filters.q);
  const [paying, setPaying] = React.useState<{ row: VendorPaymentRow; group: VendorPaymentEventGroup } | null>(null);

  const setParam = React.useCallback(
    (patch: Partial<Filters>) => {
      const next = new URLSearchParams(searchParams?.toString() ?? "");
      for (const [k, v] of Object.entries(patch)) {
        if (!v || v === "ALL") next.delete(k);
        else next.set(k, v);
      }
      const qs = next.toString();
      startNav(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
    },
    [pathname, router, searchParams],
  );

  // What this box last wrote to the address. Any other change to ?q= (filters
  // put back on return, browser Back/Forward) is copied INTO the box; before,
  // the box kept its old text and then wrote it over the address.
  const lastWrittenQ = React.useRef(filters.q);
  React.useEffect(() => {
    if (filters.q === lastWrittenQ.current) return;
    lastWrittenQ.current = filters.q;
    setSearch(filters.q);
  }, [filters.q]);

  // Debounced search → URL (server filters).
  // Opening a quotation or booking right after typing must not be undone by the late search.
  const timer = React.useRef<number | undefined>(undefined);
  useCancelTimerOnLeave(timer);
  React.useEffect(() => {
    if (search.trim() === filters.q) return;
    timer.current = window.setTimeout(() => {
      lastWrittenQ.current = search.trim();
      setParam({ q: search.trim() });
    }, 350);
    return () => window.clearTimeout(timer.current);
  }, [search, filters.q, setParam]);

  const chipCount = (v: string) =>
    v === "ALL" ? totals.count : v === "PENDING" ? totals.byStatus.PENDING : v === "PARTIAL" ? totals.byStatus.PARTIAL : totals.byStatus.FULL;
  const anyFilter = filters.status !== "ALL" || !!filters.month || !!filters.vendor || !!filters.q;

  return (
    <div className="space-y-4">
      {/* Filter bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="radiogroup" aria-label="Payment status" className="flex flex-wrap gap-2">
          {CHIPS.map((c) => {
            const active = filters.status === c.value;
            return (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setParam({ status: c.value })}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
                  active ? CHIP_ACTIVE[c.value] : "border-border/70 bg-background/60 text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {c.label}
                <span className={cn("numeric rounded-full px-1.5 text-xs", active ? "bg-white/25" : "bg-muted")}>{chipCount(c.value)}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search event, client, vendor, UTR…"
              className="h-9 w-[240px] pl-8"
              aria-label="Search vendor payments"
            />
          </div>
          <Input
            type="month"
            value={filters.month}
            onChange={(e) => setParam({ month: e.target.value })}
            className="h-9 w-[160px]"
            aria-label="Event month"
          />
          <Select value={filters.vendor || "ALL"} onValueChange={(v) => setParam({ vendor: v })}>
            <SelectTrigger className="h-9 w-[190px]" aria-label="Vendor">
              <SelectValue placeholder="All vendors" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All vendors</SelectItem>
              {vendors.map((v) => (
                <SelectItem key={v.id} value={v.id}>
                  {v.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {anyFilter && (
            <Button
              variant="ghost"
              size="sm"
              className="h-9 gap-1 text-muted-foreground"
              onClick={() => {
                // The box's own write, so what is typed next is not undone
                // when the cleared page arrives.
                lastWrittenQ.current = "";
                setSearch("");
                setParam({ status: "ALL", month: "", vendor: "", q: "" });
              }}
            >
              <XIcon className="size-3.5" />
              Clear
            </Button>
          )}
          {navPending && <Loader2Icon className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
        </div>
      </div>

      {truncated && (
        <p className="text-xs text-muted-foreground">
          Showing the most recent 1,000 vendor lines. Use the month or vendor filter to narrow the list.
        </p>
      )}

      {groups.length === 0 ? (
        <div className="surface-glass rounded-[22px]">
          <EmptyState
            icon={<HandCoinsIcon className="size-5" />}
            title={anyFilter ? "Nothing matches these filters" : "No vendor payments yet"}
            description={
              anyFilter
                ? "Try a different status, month or vendor."
                : "Vendor payment entries appear here when a quotation with vendor packages is booked (slot blocked)."
            }
          />
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <EventCard key={g.key} group={g} canRecord={canRecord} viewer={viewer} onPay={(row) => setPaying({ row, group: g })} />
          ))}
        </div>
      )}

      <RecordPaymentDialog target={paying} viewer={viewer} onClose={() => setPaying(null)} />
    </div>
  );
}

// ============================================================
// One event
// ============================================================

function EventCard({
  group,
  canRecord,
  viewer,
  onPay,
}: {
  group: VendorPaymentEventGroup;
  canRecord: boolean;
  viewer: Viewer;
  onPay: (row: VendorPaymentRow) => void;
}) {
  const [open, setOpen] = React.useState<Record<string, boolean>>({});

  return (
    <div className="overflow-hidden surface-glass rounded-[22px]">
      <div className="flex flex-col gap-2 border-b border-border/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-base font-semibold">{group.eventName}</h3>
            {group.bookingCancelled ? <StatusPill label="Booking cancelled" hue="rose" size="xs" /> : <StatusBadge status={group.status} />}
          </div>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CalendarIcon className="size-3.5" />
              <span className="numeric">{dateLabel(group.eventDate)}</span>
            </span>
            {group.clientName && (
              <span className="inline-flex items-center gap-1">
                <UserIcon className="size-3.5" />
                {group.clientName}
              </span>
            )}
            {group.quotationId && group.quoteNumber && (
              <Link href={`/quotations/${group.quotationId}`} className="numeric hover:text-foreground hover:underline">
                {group.quoteNumber}
              </Link>
            )}
            {group.bookingId && group.bookingNumber && (
              <Link href={`/bookings/${group.bookingId}`} className="numeric hover:text-foreground hover:underline">
                {group.bookingNumber}
              </Link>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-4 text-right text-xs">
          {/*
            The booking was cancelled but some entries are still open (the
            automatic close at cancel time failed, or the books were closed).
            Once the quote is unlinked its own page no longer offers Refresh, so
            the re-run lives here: unpaid entries are cancelled (accrual
            reversed); paid ones stay, flagged for recovery.
          */}
          {canRecord && group.bookingCancelled && group.quotationId && group.rows.some((r) => r.paid <= 0.004) && (
            <RefreshQuoteVendorBillsButton quotationId={group.quotationId} label="Close entries" />
          )}
          <div>
            <p className="text-muted-foreground">Vendor cost</p>
            <p className="numeric text-sm font-semibold">{money(group.amount)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Paid</p>
            <p className="numeric text-sm font-semibold text-success">{money(group.paid)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Outstanding</p>
            <p className={cn("numeric text-sm font-semibold", group.outstanding > 0 ? "text-destructive" : "text-muted-foreground")}>
              {money(group.outstanding)}
            </p>
          </div>
        </div>
      </div>

      <Table>
        <TableHeader>
          <TableRow className="bg-muted/30 hover:bg-muted/30 [&>th]:h-9 [&>th]:text-meta [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-[0.05em] [&>th]:text-muted-foreground">
            <TableHead className="w-8" />
            <TableHead>Vendor</TableHead>
            <TableHead>Service</TableHead>
            <TableHead className="text-right">Quoted vendor amount</TableHead>
            <TableHead className="text-right">Paid</TableHead>
            <TableHead className="text-right">Outstanding</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {group.rows.map((r) => {
            const expanded = !!open[r.billId];
            return (
              <React.Fragment key={r.billId}>
                <TableRow>
                  <TableCell className="w-8 pr-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="size-7 p-0"
                      aria-expanded={expanded}
                      aria-label={expanded ? "Hide payment history" : "Show payment history"}
                      onClick={() => setOpen((o) => ({ ...o, [r.billId]: !o[r.billId] }))}
                    >
                      {expanded ? <ChevronDownIcon className="size-4" /> : <ChevronRightIcon className="size-4" />}
                    </Button>
                  </TableCell>
                  <TableCell className="max-w-[200px]">
                    <span className="block truncate font-medium">{r.vendorName}</span>
                    <span className="block truncate text-xs text-muted-foreground numeric">
                      {r.billNumber}
                      {r.billStatus === "DRAFT" ? " · awaiting approval" : r.approvedByName ? ` · approved by ${r.approvedByName}` : ""}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[220px]">
                    <span className="block truncate">{r.service}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[r.category, r.qty != null && r.unitCost != null ? `${r.qty} × ${money(r.unitCost)}` : null].filter(Boolean).join(" · ")}
                    </span>
                  </TableCell>
                  <TableCell className="numeric text-right font-semibold">{money(r.amount)}</TableCell>
                  <TableCell className="numeric text-right text-success">{money(r.paid)}</TableCell>
                  <TableCell className="numeric text-right font-semibold">
                    {r.outstanding > 0 ? <span className="text-destructive">{money(r.outstanding)}</span> : <span className="text-muted-foreground">{money(0)}</span>}
                  </TableCell>
                  <TableCell>
                    <RowStatus row={r} />
                  </TableCell>
                  <TableCell className="text-right">
                    <RowAction row={r} canRecord={canRecord} viewer={viewer} onPay={onPay} />
                  </TableCell>
                </TableRow>
                {expanded && (
                  <TableRow className="bg-muted/20 hover:bg-muted/20">
                    <TableCell />
                    <TableCell colSpan={7} className="py-3">
                      <PaymentHistory row={r} />
                    </TableCell>
                  </TableRow>
                )}
              </React.Fragment>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function RowAction({
  row,
  canRecord,
  viewer,
  onPay,
}: {
  row: VendorPaymentRow;
  canRecord: boolean;
  viewer: Viewer;
  onPay: (row: VendorPaymentRow) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  if (row.bookingCancelled) {
    return (
      <span className="text-xs text-muted-foreground" title="The booking was cancelled, so nothing more can be paid on this bill.">
        {row.paid > 0 ? `Recover ${money(row.paid)} from vendor` : "Booking cancelled"}
      </span>
    );
  }

  if (row.billStatus === "DRAFT") {
    if (!canRecord) return <span className="text-xs text-muted-foreground">Needs approval</span>;
    // Approving (accruing) and recording the payment are two people's jobs:
    // whoever approves here can't record this bill's payment afterwards.
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-8 gap-1.5"
        disabled={pending}
        title="Approve the vendor cost (posts it to the books). A different person then records the payment."
        onClick={() =>
          startTransition(async () => {
            try {
              const res = await approveVendorBill(row.billId);
              if (res.success) {
                toast.success(`${row.billNumber} approved`, {
                  description: `Vendor cost posted to the books (entry ${res.data.entryNo}). A different person now records the payment.`,
                });
                router.refresh();
              } else {
                toast.error(res.error);
              }
            } catch {
              toast.error("Something went wrong. Nothing was saved — please try again.");
            }
          })
        }
      >
        {pending ? <Loader2Icon className="size-3.5 animate-spin" /> : <CheckCircle2Icon className="size-3.5" />}
        Approve
      </Button>
    );
  }

  if (canRecord && row.outstanding > 0) {
    const mine = approvedByViewer(row, viewer);
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-8 gap-1.5 border-success/25 text-success hover:bg-success/10 hover:text-success"
        title={mine ? "You approved this bill, so a different person must record its payment." : undefined}
        onClick={() => onPay(row)}
      >
        <BanknoteIcon className="size-3.5" />
        Record payment
      </Button>
    );
  }

  return <span className="text-xs text-muted-foreground">{row.outstanding > 0 ? "—" : "Settled"}</span>;
}

function PaymentHistory({ row }: { row: VendorPaymentRow }) {
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-[0.05em] text-muted-foreground">
        <HistoryIcon className="size-3.5" />
        Payment history
      </p>
      {row.history.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {row.history.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="numeric font-semibold">{money(h.amount)}</span>
              {h.kind === "NETTED_ADVANCE" ? (
                <span className="text-muted-foreground">{h.notes}</span>
              ) : (
                <>
                  <span className="numeric text-muted-foreground">
                    {h.paidOn ? dateLabel(h.paidOn) : h.paidAt ? new Date(h.paidAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "Not paid yet"}
                  </span>
                  {h.paymentMode && <span>{VENDOR_PAYMENT_MODE_LABEL[h.paymentMode] ?? h.paymentMode}</span>}
                  {h.transactionRef && <span className="numeric break-all text-muted-foreground">Ref {h.transactionRef}</span>}
                  {h.status !== "PAID" && (
                    <StatusPill label={h.status === "APPROVED" ? "Approved, not paid" : "Awaiting approval"} hue="slate" size="xs" />
                  )}
                  {h.recordedBy && <span className="text-xs text-muted-foreground">by {h.recordedBy}</span>}
                  {h.hasProof && <ViewProofButton payoutId={h.id} />}
                  <Link href={`/payouts/${h.id}`} className="numeric text-xs text-muted-foreground hover:text-foreground hover:underline">
                    {h.referenceNumber ?? "Payout"}
                  </Link>
                  {h.notes && <span className="w-full text-xs text-muted-foreground">{h.notes}</span>}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {row.notes && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{row.notes}</p>}
    </div>
  );
}

// ============================================================
// Record payment
// ============================================================

const TWO_PERSON_RULE =
  "Vendor payments follow a two-person rule: one person approves the bill (posting the vendor cost to the books) and a different person records the payment. A Super Admin is exempt.";

function RecordPaymentDialog({
  target,
  viewer,
  onClose,
}: {
  target: { row: VendorPaymentRow; group: VendorPaymentEventGroup } | null;
  viewer: Viewer;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [amount, setAmount] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [details, setDetails] = React.useState<PaymentDetailsValue>(emptyPaymentDetails);
  /** Why the server refused (two-person rule, not approved, booking cancelled), shown in the dialog. */
  const [refusal, setRefusal] = React.useState<{ code: string; message: string } | null>(null);

  const row = target?.row;
  const blockedForMe = !!row && approvedByViewer(row, viewer);
  // Money already queued in a payout for this bill can't be paid again here.
  const payable = row ? Math.max(0, Math.round((row.outstanding - row.inFlight) * 100) / 100) : 0;

  React.useEffect(() => {
    if (!row) return;
    setAmount(String(payable));
    setNotes("");
    setDetails(emptyPaymentDetails());
    setRefusal(null);
  }, [row, payable]);

  function submit() {
    if (!row) return;
    const amt = Number(amount.replace(/[,\s₹]/g, ""));
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error("Enter the amount paid.");
      return;
    }
    if (amt > row.outstanding + 0.005) {
      toast.error(`That's more than what's owed — only ${money(row.outstanding)} is outstanding.`);
      return;
    }
    const err = paymentDetailsError(details);
    if (err) {
      toast.error(err);
      return;
    }
    startTransition(async () => {
      try {
        const res = await recordVendorPayment({
          billId: row.billId,
          amount: amt,
          paidOn: details.paidOn,
          paymentMode: details.paymentMode,
          transactionRef: details.transactionRef.trim(),
          proofUrl: details.proofUrl || undefined,
          notes: notes.trim() || undefined,
        });
        if (res.success) {
          toast.success(`Recorded ${money(res.data.amount)} to ${row.vendorName}`, { description: res.data.message });
          onClose();
          router.refresh();
        } else if (res.code === "TWO_PERSON" || res.code === "NEEDS_APPROVAL" || res.code === "BOOKING_CANCELLED") {
          // Explain it in the dialog rather than a toast that disappears.
          setRefusal({ code: res.code, message: res.error });
          if (res.code !== "TWO_PERSON") router.refresh();
        } else {
          toast.error(res.error);
        }
      } catch {
        toast.error("Something went wrong. Nothing was saved — please try again.");
      }
    });
  }

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            {row && target ? (
              <>
                {row.vendorName} · {row.service} · {target.group.eventName}
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {row && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-2xl border border-border/60 bg-muted/30 p-3 text-center text-xs">
              <div>
                <p className="text-muted-foreground">Vendor amount</p>
                <p className="numeric text-sm font-semibold">{money(row.amount)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Paid so far</p>
                <p className="numeric text-sm font-semibold text-success">{money(row.paid)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Outstanding</p>
                <p className="numeric text-sm font-semibold text-destructive">{money(row.outstanding)}</p>
              </div>
            </div>
            {row.inFlight > 0 && (
              <p className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs">
                {money(row.inFlight)} is already queued in a payout for this bill. If this transfer is that payout, mark it paid from the
                Payouts page instead.
              </p>
            )}
            {(blockedForMe || refusal) && (
              <div className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs">
                <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
                <div className="space-y-1">
                  <p className="font-medium text-destructive">
                    {refusal?.message ??
                      `You approved ${row.billNumber}, so a different person must record its payment.`}
                  </p>
                  {(blockedForMe || refusal?.code === "TWO_PERSON" || refusal?.code === "NEEDS_APPROVAL") && (
                    <p className="text-muted-foreground">{TWO_PERSON_RULE} Ask a colleague with payment rights to record this transfer.</p>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="vp-amount">Amount paid</Label>
              <Input
                id="vp-amount"
                inputMode="decimal"
                value={amount}
                disabled={pending}
                onChange={(e) => setAmount(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">Up to {money(payable)} can be recorded now.</p>
            </div>

            <PaymentDetailsFields idPrefix="vp" value={details} onChange={setDetails} disabled={pending} />

            <div className="space-y-2">
              <Label htmlFor="vp-notes">
                Notes <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Textarea id="vp-notes" rows={2} maxLength={1000} value={notes} disabled={pending} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || !row || payable <= 0 || blockedForMe || !!refusal}>
            {pending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
            Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
