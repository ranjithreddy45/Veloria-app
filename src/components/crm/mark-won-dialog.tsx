"use client";

import * as React from "react";
import { toast } from "sonner";
import { Loader2, IndianRupee } from "lucide-react";
import { updateLeadStatus, wonAsksForReason } from "@/actions/lead.actions";
import { UnpaidFields } from "@/components/crm/unpaid-fields";
import type { UnpaidAnswer } from "@/lib/sales-ops/rules";
import type { WonBookingInput } from "@/lib/crm/won-booking";
import { istDayKey } from "@/lib/crm/ist-month";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

interface MarkWonDialogProps {
  leadId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after the lead is Won and its booking is saved. */
  onWon?: () => void;
  /**
   * How to save it. Defaults to updateLeadStatus(leadId, "WON", booking); the
   * pipeline passes its own so the deal move and the booking commit together.
   */
  submit?: (booking: WonBookingInput) => Promise<{ success: boolean; error?: string }>;
}

/**
 * The one way to mark a lead Won by hand. Won needs the booking value, so the
 * value is asked for here and sent with the status change in one call — every
 * status picker that offers "Won" opens this instead of changing the status
 * directly (a bare Won change is refused by the server for want of the value).
 */
export function MarkWonDialog({ leadId, open, onOpenChange, onWon, submit }: MarkWonDialogProps) {
  const [pending, setPending] = React.useState(false);
  const [bookingValue, setBookingValue] = React.useState("");
  const [guestCount, setGuestCount] = React.useState("");
  const [today, setToday] = React.useState("");
  const [closedOn, setClosedOn] = React.useState("");
  // No payment recorded yet: the dialog asks why (sales accountability). The server decides either way.
  const [asksWhy, setAsksWhy] = React.useState(false);
  const [unpaid, setUnpaid] = React.useState<UnpaidAnswer>({ reason: "" });

  // Fresh fields every time it opens.
  React.useEffect(() => {
    if (open) {
      setBookingValue("");
      setGuestCount("");
      const day = istDayKey(new Date());
      setToday(day);
      setClosedOn(day);
      setAsksWhy(false);
      setUnpaid({ reason: "" });
      let live = true;
      wonAsksForReason(leadId).then((ask) => live && setAsksWhy(ask)).catch(() => {});
      return () => {
        live = false;
      };
    }
  }, [open, leadId]);

  async function confirm() {
    const value = Number(bookingValue);
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Enter a booking value greater than 0.");
      return;
    }
    const guests = guestCount ? Number(guestCount) : undefined;
    setPending(true);
    try {
      const booking: WonBookingInput = {
        bookingValue: value,
        guestCount: guests,
        // Today is what happens anyway; only a different day is worth keeping.
        ...(closedOn && closedOn !== today ? { closedOn } : {}),
        ...(asksWhy ? { unpaid } : {}),
      };
      const res = submit
        ? await submit(booking)
        : await updateLeadStatus(leadId, "WON", booking);
      if (!res.success) {
        // Keep the dialog open so the rep can fix it (assign an owner, change quality…).
        toast.error(res.error ?? "Couldn't mark the lead Won.");
        return;
      }
      toast.success("Lead won — booking recorded.");
      onOpenChange(false);
      onWon?.();
    } catch {
      toast.error("Couldn't mark the lead Won. Refresh the page and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>Mark this lead Won</DialogTitle>
          <DialogDescription>
            Record the booking so it can be sent to Google Ads as a confirmed booking. The value is
            the actual booking amount.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!pending && bookingValue && !(asksWhy && !unpaid.reason)) void confirm();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="won-value">Booking value (₹) *</Label>
            <div className="relative">
              <IndianRupee className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="won-value"
                inputMode="numeric"
                className="pl-8"
                placeholder="e.g. 320000"
                value={bookingValue}
                onChange={(e) => setBookingValue(e.target.value.replace(/[^\d]/g, ""))}
                autoFocus
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="won-guests">Guest count</Label>
            <Input
              id="won-guests"
              inputMode="numeric"
              placeholder="e.g. 300"
              value={guestCount}
              onChange={(e) => setGuestCount(e.target.value.replace(/[^\d]/g, ""))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="won-closed-on">Which day did the customer confirm?</Label>
            <Input
              id="won-closed-on"
              type="date"
              max={today}
              value={closedOn}
              onChange={(e) => setClosedOn(e.target.value)}
              aria-describedby="won-closed-on-help"
            />
            <p id="won-closed-on-help" className="text-detail text-muted-foreground">
              If it was last month, pick that day. The win then counts in that month.
            </p>
          </div>
          {asksWhy && <UnpaidFields value={unpaid} onChange={setUnpaid} />}
          {/* Lets Enter submit; the visible button lives in the footer. */}
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={confirm} disabled={pending || !bookingValue || (asksWhy && !unpaid.reason)}>
            {pending && <Loader2 className="mr-2 size-4 animate-spin" />}
            Mark Won
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
