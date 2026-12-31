"use client";

import * as React from "react";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  MoreHorizontalIcon,
  XCircleIcon,
  ClockIcon,
  UnlockIcon,
  CheckCircle2Icon,
  AlertTriangleIcon,
  CalendarIcon,
  CalendarClockIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { LOOK_BUTTON_ICON } from "@/lib/ui/workspace-look";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  cancelBooking,
  placeHold,
  releaseHold,
  completeBooking,
  confirmBooking,
} from "@/actions/booking.actions";
import { celebrate } from "@/lib/celebrate";
import { EXTEND_HOLD_LABEL } from "@/lib/holds/hold-extension";
import { ExtendHoldDialog } from "./extend-hold-dialog";

// ============================================================
// BookingActions Component
// ============================================================

interface BookingActionsProps {
  bookingId: string;
  currentStatus: string;
  /** SUPER_ADMIN may override the completion quality gate. */
  canOverride?: boolean;
  /** When the hold ends (ISO). A hold without an end time can't be extended, so the menu hides it. */
  holdExpiresAt?: string | null;
}

export function BookingActions({ bookingId, currentStatus, canOverride = false, holdExpiresAt = null }: BookingActionsProps) {
  const router = useRouter();
  // Releasing a hold and cancelling need bookings:cancel (admins / Finance);
  // Sales saw both and got "Insufficient permissions".
  const { user: viewer } = useCurrentUser();
  const canCancel = !!viewer?.role && hasPermission(viewer.role, "bookings:cancel");
  const [isPending, setIsPending] = React.useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = React.useState(false);
  const [holdDialogOpen, setHoldDialogOpen] = React.useState(false);
  // Extend hold: placeHold on a HOLD booking, which it checks again (extend-hold-dialog.tsx).
  const [extendDialogOpen, setExtendDialogOpen] = React.useState(false);
  const [completeDialogOpen, setCompleteDialogOpen] = React.useState(false);
  const [cancelReason, setCancelReason] = React.useState("");
  const [holdHours, setHoldHours] = React.useState(48);
  const [gateFailures, setGateFailures] = React.useState<string[]>([]);

  async function handleComplete(override = false) {
    setIsPending(true);
    try {
      const result = await completeBooking(bookingId, { override });
      if (result.success) {
        setCompleteDialogOpen(false);
        setGateFailures([]);
        if (result.defectFree) {
          celebrate();
          toast.success("Event completed — defect-free! 🎉", {
            description: result.pointsAwarded
              ? `+${result.pointsAwarded} Velos awarded.`
              : undefined,
          });
        } else {
          toast.success("Event marked completed.");
        }
        router.refresh();
      } else if (result.gate && result.gate.length > 0) {
        // Quality gate blocked it — surface the unmet checks in the dialog.
        setGateFailures(result.gate);
        setCompleteDialogOpen(true);
      } else {
        toast.error(result.error ?? "Failed to complete booking");
      }
    } catch {
      toast.error("Failed to complete booking");
    } finally {
      setIsPending(false);
    }
  }

  async function handleCancel() {
    setIsPending(true);
    try {
      const result = await cancelBooking(bookingId, cancelReason || undefined);
      if (result.success) {
        toast.success("Booking cancelled successfully");
        setCancelDialogOpen(false);
        setCancelReason("");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to cancel booking");
    } finally {
      setIsPending(false);
    }
  }

  async function handlePlaceHold() {
    setIsPending(true);
    try {
      const result = await placeHold(bookingId, holdHours);
      if (result.success) {
        toast.success(`Hold placed for ${holdHours} hours`);
        setHoldDialogOpen(false);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to place hold");
    } finally {
      setIsPending(false);
    }
  }

  async function handleConfirm() {
    setIsPending(true);
    try {
      const result = await confirmBooking(bookingId);
      if (result.success) {
        toast.success("Booking confirmed — slot locked");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to confirm booking");
    } finally {
      setIsPending(false);
    }
  }

  async function handleReleaseHold() {
    setIsPending(true);
    try {
      const result = await releaseHold(bookingId);
      if (result.success) {
        toast.success("Hold released, booking cancelled");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to release hold");
    } finally {
      setIsPending(false);
    }
  }

  const isCancelled = currentStatus === "CANCELLED";
  const isCompleted = currentStatus === "COMPLETED";
  const isHold = currentStatus === "HOLD";
  const canConfirm = currentStatus === "HOLD" || currentStatus === "TENTATIVE";

  if (isCancelled || isCompleted) {
    return null;
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="More actions"
            disabled={isPending}
            className={`${LOOK_BUTTON_ICON} border border-border bg-card data-[state=open]:border-primary data-[state=open]:text-primary disabled:opacity-50`}
          >
            <MoreHorizontalIcon className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {canConfirm && (
            <DropdownMenuItem onClick={handleConfirm}>
              <CheckCircle2Icon className="mr-2 size-4" />
              Confirm booking
            </DropdownMenuItem>
          )}
          {isHold && holdExpiresAt && (
            <DropdownMenuItem onClick={() => setExtendDialogOpen(true)}>
              <CalendarClockIcon className="mr-2 size-4" />
              {EXTEND_HOLD_LABEL}
            </DropdownMenuItem>
          )}
          {isHold && canCancel && (
            <DropdownMenuItem onClick={handleReleaseHold}>
              <UnlockIcon className="mr-2 size-4" />
              Release hold
            </DropdownMenuItem>
          )}
          {/* The server only places a TENTATIVE booking on hold (holdChangeRefusal);
              a HOLD is extended above, and a confirmed booking is never put back on hold. */}
          {currentStatus === "TENTATIVE" && (
            <DropdownMenuItem onClick={() => setHoldDialogOpen(true)}>
              <ClockIcon className="mr-2 size-4" />
              Place hold
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => router.push(`/bookings/${bookingId}/edit`)}>
            <CalendarIcon className="mr-2 size-4" />
            Change / reschedule slot
          </DropdownMenuItem>
          {(currentStatus === "CONFIRMED" || currentStatus === "IN_PROGRESS") && (
            <DropdownMenuItem
              onClick={() => {
                setGateFailures([]);
                setCompleteDialogOpen(true);
              }}
            >
              <CheckCircle2Icon className="mr-2 size-4" />
              Mark completed
            </DropdownMenuItem>
          )}
          {canCancel && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setCancelDialogOpen(true)}
              >
                <XCircleIcon className="mr-2 size-4" />
                Cancel booking
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Cancel Dialog */}
      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel booking</DialogTitle>
            <DialogDescription>
              Are you sure you want to cancel this booking? This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Label htmlFor="cancel-reason">Reason (optional)</Label>
            <Textarea
              id="cancel-reason"
              placeholder="Enter cancellation reason..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setCancelDialogOpen(false)}
              disabled={isPending}
            >
              Keep booking
            </Button>
            <Button
              variant="destructive"
              onClick={handleCancel}
              disabled={isPending}
            >
              {isPending ? "Cancelling..." : "Cancel Booking"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Hold Dialog */}
      <Dialog open={holdDialogOpen} onOpenChange={setHoldDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Place hold</DialogTitle>
            <DialogDescription>
              Place a temporary hold on this booking. The hold will expire after
              the specified time.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Label htmlFor="hold-hours">Hold duration (hours)</Label>
            <Input
              id="hold-hours"
              type="number"
              min="1"
              max="168"
              value={holdHours}
              onChange={(e) => setHoldHours(parseInt(e.target.value) || 48)}
            />
            <p className="text-xs text-muted-foreground">
              Hold will expire in {holdHours} hours (
              {Math.round((holdHours / 24) * 10) / 10} days)
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setHoldDialogOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button onClick={handlePlaceHold} disabled={isPending}>
              {isPending ? "Placing Hold..." : "Place Hold"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Extend hold — same permission as Place Hold (bookings:update, checked by placeHold) */}
      <ExtendHoldDialog
        bookingId={bookingId}
        open={extendDialogOpen}
        onOpenChange={setExtendDialogOpen}
      />

      {/* Complete Dialog — quality gate (poka-yoke) */}
      <Dialog open={completeDialogOpen} onOpenChange={setCompleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark event completed</DialogTitle>
            <DialogDescription>
              Completing closes out the event. It must pass the quality checklist
              first — final payment cleared, function sheet published, guest count
              set, and the event date passed.
            </DialogDescription>
          </DialogHeader>

          {gateFailures.length > 0 ? (
            <div className="space-y-3 rounded-xl border border-warning/20 bg-warning/10 p-3">
              <p className="flex items-center gap-2 text-sm font-medium text-warning">
                <AlertTriangleIcon className="size-4" />
                Not ready to complete
              </p>
              <ul className="space-y-1.5">
                {gateFailures.map((f) => (
                  <li key={f} className="flex gap-2 text-body text-warning">
                    <span aria-hidden className="mt-0.5">•</span>
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              {canOverride && (
                <p className="text-detail text-muted-foreground">
                  As a super admin you may override and complete anyway. Overridden
                  completions are recorded and do not earn quality points.
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              A clean, defect-free completion rewards the booking owner with Velos
              points. Proceed?
            </p>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setCompleteDialogOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            {gateFailures.length > 0 ? (
              canOverride && (
                <Button
                  variant="destructive"
                  onClick={() => handleComplete(true)}
                  disabled={isPending}
                >
                  {isPending ? "Completing…" : "Override & complete"}
                </Button>
              )
            ) : (
              <Button onClick={() => handleComplete(false)} disabled={isPending}>
                {isPending ? "Completing…" : "Mark completed"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
