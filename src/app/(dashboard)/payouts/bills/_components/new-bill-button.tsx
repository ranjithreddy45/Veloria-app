"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PlusIcon, Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { createVendorBill } from "@/actions/vendor-bill.actions";

// ============================================================
// Types
// ============================================================

export type BillableLine = {
  bookingVendorId: string;
  vendorId: string;
  vendorName: string;
  role: string | null;
  agreedRate: number;
  bookingId: string;
  bookingNumber: string;
  eventName: string;
  eventDate: string | Date | null;
  /** A live bill already raised for the same booking + vendor from the booked quotation. */
  quotationBillNumber?: string | null;
};

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const EXPENSE_OPTIONS: { value: string; label: string }[] = [
  { value: "5010", label: "Catering (5010)" },
  { value: "5020", label: "Décor (5020)" },
  { value: "5030", label: "Staffing (5030)" },
  { value: "5040", label: "AV (5040)" },
  { value: "5230", label: "Procurement (5230)" },
];

type Mode = "line" | "manual";

// ============================================================
// NewBillButton
// ============================================================

export function NewBillButton({
  billable,
  vendors,
  showDueDate = false,
}: {
  billable: BillableLine[];
  /** finance-ops step 3: ask for the day the vendor must be paid (only while Finance controls are on). */
  showDueDate?: boolean;
  /** The vendor DIRECTORY — the Manual tab's source. See the note below. */
  vendors: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [mode, setMode] = React.useState<Mode>("line");
  const [pending, startTransition] = React.useTransition();

  // Mode A — from an agreed vendor line
  const [bookingVendorId, setBookingVendorId] = React.useState("");
  // The vendor is already billed for this booking from the quotation: the user
  // must confirm this is a SEPARATE service before a second bill is raised.
  const [separateService, setSeparateService] = React.useState(false);
  const selectedLine = React.useMemo(() => billable.find((l) => l.bookingVendorId === bookingVendorId) ?? null, [billable, bookingVendorId]);

  // Mode B — manual
  const [vendorId, setVendorId] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [expenseCode, setExpenseCode] = React.useState("5230");
  const [description, setDescription] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [dueDate, setDueDate] = React.useState("");

  // The Manual tab lists the VENDOR DIRECTORY, not the billable lines.
  //
  // It used to derive its options from `billable` — the un-billed booking-vendor
  // lines. So once every agreed line was billed, this dropdown was empty and
  // read "No vendors available", making the Manual tab unusable in exactly the
  // situation it exists for: billing a vendor for something that is NOT tied to
  // a booking line. If it could only ever offer vendors that already had a
  // billable line, the "From agreed line" tab would do the same job better.
  const vendorOptions = React.useMemo(
    () => [...vendors].sort((a, b) => a.name.localeCompare(b.name)),
    [vendors]
  );

  function reset() {
    setBookingVendorId("");
    setSeparateService(false);
    setVendorId("");
    setAmount("");
    setExpenseCode("5230");
    setDescription("");
    setNotes("");
    setDueDate("");
  }

  function submit() {
    if (mode === "line") {
      if (!bookingVendorId) {
        toast.error("Pick an agreed vendor line.");
        return;
      }
      if (selectedLine?.quotationBillNumber && !separateService) {
        toast.error(`This vendor is already billed for this booking as ${selectedLine.quotationBillNumber}. Tick "separate service" only if this bill is for something else.`);
        return;
      }
      startTransition(async () => {
        // Send the classification fields too. This used to post ONLY the id,
        // so every booking-derived bill landed on the default expense account
        // (5230 Procurement) whatever it was actually for — catering, décor and
        // AV all filed as procurement, quietly miscategorising the P&L. The
        // amount still comes from the line's agreed rate server-side.
        const res = await createVendorBill({
          bookingVendorId,
          expenseCode,
          description: description.trim() || undefined,
          notes: notes.trim() || undefined,
          separateService: separateService || undefined,
          dueDate: (showDueDate && dueDate) || undefined,
        });
        if (res.success) {
          toast.success("Vendor bill created");
          setOpen(false);
          reset();
          router.refresh();
        } else {
          toast.error(res.error);
        }
      });
      return;
    }

    // manual
    const amt = Number(amount);
    if (!vendorId) {
      toast.error("Pick a vendor.");
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error("Enter a valid amount.");
      return;
    }
    startTransition(async () => {
      const res = await createVendorBill({
        vendorId,
        amount: amt,
        expenseCode,
        description: description.trim() || undefined,
        notes: notes.trim() || undefined,
        dueDate: (showDueDate && dueDate) || undefined,
      });
      if (res.success) {
        toast.success("Vendor bill created");
        setOpen(false);
        reset();
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button className="hover-lift">
          <PlusIcon className="mr-2 size-4" />
          New bill
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New vendor bill</DialogTitle>
          <DialogDescription>
            Accrue what a vendor is owed. Approving it posts to the general ledger.
          </DialogDescription>
        </DialogHeader>

        {/* Mode toggle */}
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {(
            [
              { value: "line", label: "From agreed line" },
              { value: "manual", label: "Manual" },
            ] as { value: Mode; label: string }[]
          ).map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => setMode(t.value)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                mode === t.value
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {mode === "line" ? (
          <div className="space-y-2">
            <Label>Agreed vendor line</Label>
            {billable.length === 0 ? (
              <p className="rounded-md border border-dashed border-border/70 px-3 py-6 text-center text-sm text-muted-foreground">
                No un-billed agreed vendor lines. Add vendors to a booking first, or use the
                Manual tab.
              </p>
            ) : (
              <Select
                value={bookingVendorId}
                onValueChange={(v) => {
                  setBookingVendorId(v);
                  setSeparateService(false);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select an agreed line" />
                </SelectTrigger>
                <SelectContent>
                  {billable.map((l) => (
                    <SelectItem key={l.bookingVendorId} value={l.bookingVendorId}>
                      {l.vendorName} — {l.eventName} ({inr.format(l.agreedRate)})
                      {l.quotationBillNumber ? " · already billed from quote" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <p className="text-xs text-muted-foreground">
              The vendor and amount are derived from the agreed rate on the booking line.
            </p>
            {selectedLine?.quotationBillNumber && (
              <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs">
                <p>
                  {selectedLine.vendorName} is already billed for this booking from the quotation as{" "}
                  <span className="numeric font-medium">{selectedLine.quotationBillNumber}</span> (see Vendor Payments). A second bill
                  for the same service would pay the vendor twice.
                </p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-3.5"
                    checked={separateService}
                    onChange={(e) => setSeparateService(e.target.checked)}
                  />
                  This bill is for a separate service
                </label>
              </div>
            )}

            {/*
              Classification belongs on BOTH paths. These fields existed only on
              the Manual tab, so a bill raised from an agreed line always posted
              to the default expense account and carried no description — the
              accounts payable ledger ended up full of undescribed Procurement
              entries no matter what the vendor actually supplied.
            */}
            {billable.length > 0 && (
              <div className="space-y-4 pt-2">
                <div className="space-y-2">
                  <Label>Expense account</Label>
                  <Select value={expenseCode} onValueChange={setExpenseCode}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {EXPENSE_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>Description</Label>
                  <Input
                    placeholder="What is this bill for?"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>

                {showDueDate && (
                  <div className="space-y-2">
                    <Label>Pay the vendor by (optional)</Label>
                    <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                  </div>
                )}

                <div className="space-y-2">
                  <Label>Notes</Label>
                  <Textarea
                    placeholder="Any additional notes…"
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Vendor</Label>
              <Select value={vendorId} onValueChange={setVendorId}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select a vendor" />
                </SelectTrigger>
                <SelectContent>
                  {vendorOptions.length === 0 ? (
                    <div className="px-2 py-1.5 text-sm text-muted-foreground">
                      No active vendors. Add one in Vendors first.
                    </div>
                  ) : (
                    vendorOptions.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.name}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Amount (₹)</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Expense account</Label>
                <Select value={expenseCode} onValueChange={setExpenseCode}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPENSE_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Description</Label>
              <Input
                placeholder="What is this bill for?"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            {showDueDate && (
              <div className="space-y-2">
                <Label>Pay the vendor by (optional)</Label>
                <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </div>
            )}

            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea
                placeholder="Any additional notes…"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending}>
            {pending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
            Create bill
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
