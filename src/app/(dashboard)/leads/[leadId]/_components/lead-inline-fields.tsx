"use client";

// ============================================================
// LeadInlineFields — inline (auto-save) editors for the Lead detail page so the
// most-changed fields don't require opening the full Edit form:
//   • Assignee (owner)     → updateLead({ assignedToId })
//   • Next follow-up date  → updateLead({ followUpDate })
// Each control saves on change via the existing updateLead server action and
// refreshes the route. The full Edit button remains for everything else.
//
// variant "bar" (the lead page's always-visible strip above the steps): the
// follow-up comes first with an Overdue badge and one-tap chips (Tomorrow /
// In 2 days / In a week, at the default time) whose toast offers Undo. The
// chip's day is worked out when it is tapped (a page left open past midnight
// still saves the right day), and a newer change closes the older Undo.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarIcon, Loader2Icon, UserIcon, ClockIcon, MapPinIcon } from "lucide-react";
import { toast } from "sonner";

import { updateLead } from "@/actions/lead.actions";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { LEAD_AREAS } from "@/lib/crm/areas";
import {
  DEFAULT_FOLLOW_UP_TIME,
  FOLLOW_UP_TIME_SLOTS,
  effectiveDue,
  formatFollowUp,
  isUntimedFollowUp,
  istAt,
  istClock,
  istDateKeyOf,
  parseSlot,
  quickFollowUpDays,
} from "@/lib/crm/follow-up-time";

/** "2026-12-15" → a local Date for the calendar to highlight. */
function localDateOf(dateKey: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** One-tap follow-up chips: days from today on India's calendar (never the same day twice). */
const FOLLOW_UP_CHIPS: { label: string; days: number }[] = [
  { label: "Tomorrow", days: 1 },
  { label: "In 2 days", days: 2 },
  { label: "In a week", days: 7 },
];
const DEFAULT_TIME_LABEL =
  FOLLOW_UP_TIME_SLOTS.find((t) => t.value === DEFAULT_FOLLOW_UP_TIME)?.label ?? DEFAULT_FOLLOW_UP_TIME;

/** The day the person clicked on the calendar, as "yyyy-mm-dd". */
function dateKeyOfLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const UNASSIGNED = "__unassigned__";
const NO_AREA = "__no_area__";

interface LeadInlineFieldsProps {
  leadId: string;
  assignedToId: string | null;
  followUpDate: string | Date | null;
  users: { id: string; name: string | null }[];
  /** Where in Bengaluru (crm/areas key), or null. */
  area?: string | null;
  /** leads:update: without it everything here is read-only. */
  canEdit?: boolean;
  /** leads:assign: without it the owner can't be changed, except claiming an unowned lead. */
  canAssign?: boolean;
  viewerId?: string | null;
  /** "grid" (default): two columns as before. "bar": follow-up first, three columns, quick chips. */
  variant?: "grid" | "bar";
}

export function LeadInlineFields({
  leadId,
  assignedToId,
  followUpDate,
  users,
  area = null,
  canEdit = true,
  canAssign = true,
  viewerId = null,
  variant = "grid",
}: LeadInlineFieldsProps) {
  const bar = variant === "bar";
  const router = useRouter();
  // Same rule as the server (lib/crm/owner-rule): only a Sales Head reassigns;
  // anyone may take an unowned lead.
  const ownerLocked = !canEdit || (!canAssign && !!assignedToId);
  const ownerOptions = canAssign
    ? users
    : users.filter((u) => u.id === assignedToId || (!assignedToId && u.id === viewerId));
  const [savingArea, setSavingArea] = React.useState(false);

  async function saveArea(value: string) {
    const next = value === NO_AREA ? "" : value;
    if (next === (area ?? "")) return;
    setSavingArea(true);
    try {
      const result = await updateLead(leadId, { area: next });
      if (result.success) {
        toast.success(next ? "Area updated" : "Area cleared");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to update area");
    } finally {
      setSavingArea(false);
    }
  }
  const [savingAssignee, setSavingAssignee] = React.useState(false);
  const [savingFollowUp, setSavingFollowUp] = React.useState(false);
  const [followUpOpen, setFollowUpOpen] = React.useState(false);
  const [draftDay, setDraftDay] = React.useState<string | null>(null);
  const [draftTime, setDraftTime] = React.useState(DEFAULT_FOLLOW_UP_TIME);
  // The open "Undo" toast, closed when a newer change is saved (its Undo
  // would otherwise wipe that newer change).
  const undoToast = React.useRef<string | number | null>(null);
  // "Overdue" is worked out after mount and once a minute (comparing with the
  // clock during render could differ between the server and the browser).
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const every = window.setInterval(tick, 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);

  async function saveAssignee(value: string) {
    const next = value === UNASSIGNED ? null : value;
    if (next === (assignedToId ?? null)) return;
    setSavingAssignee(true);
    try {
      const result = await updateLead(leadId, { assignedToId: next ?? "" });
      if (result.success) {
        toast.success("Owner updated");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to update owner");
    } finally {
      setSavingAssignee(false);
    }
  }

  // Opening the picker starts from the saved follow-up (or nothing).
  function openFollowUp(open: boolean) {
    if (open) {
      const current = followUpDate ? new Date(followUpDate) : null;
      setDraftDay(current ? istDateKeyOf(current) : null);
      if (current && !isUntimedFollowUp(current)) {
        const { hour, minute } = istClock(current);
        const slot = `${String(hour).padStart(2, "0")}:${minute < 30 ? "00" : "30"}`;
        setDraftTime(FOLLOW_UP_TIME_SLOTS.some((t) => t.value === slot) ? slot : DEFAULT_FOLLOW_UP_TIME);
      } else {
        setDraftTime(DEFAULT_FOLLOW_UP_TIME);
      }
    }
    setFollowUpOpen(open);
  }

  async function saveFollowUp(date: Date | undefined, opts: { undoable?: boolean } = {}) {
    setFollowUpOpen(false);
    setSavingFollowUp(true);
    // What Undo writes back: the saved value before this change (null = none).
    const previous = followUpDate ? new Date(followUpDate) : null;
    try {
      const result = await updateLead(leadId, { followUpDate: date ?? null });
      if (result.success) {
        if (undoToast.current !== null) {
          toast.dismiss(undoToast.current);
          undoToast.current = null;
        }
        const message = date ? `Follow-up set: ${formatFollowUp(date)}` : "Follow-up cleared";
        if (opts.undoable) {
          const id = toast.success(message, {
            action: {
              label: "Undo",
              onClick: async () => {
                if (undoToast.current === id) undoToast.current = null;
                const undone = await updateLead(leadId, { followUpDate: previous });
                if (undone.success) {
                  toast.success(previous ? `Follow-up back to ${formatFollowUp(previous)}` : "Follow-up cleared");
                  router.refresh();
                } else {
                  toast.error(undone.error);
                }
              },
            },
          });
          undoToast.current = id;
        } else {
          toast.success(date ? "Follow-up updated" : "Follow-up cleared");
        }
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to update follow-up");
    } finally {
      setSavingFollowUp(false);
    }
  }

  const followUp = followUpDate ? new Date(followUpDate) : undefined;
  const followUpOverdue = !!followUp && now !== null && effectiveDue(followUp).getTime() < now;
  const slot = parseSlot(draftTime);
  const draftInstant = draftDay && slot ? istAt(draftDay, slot.hour, slot.minute) : null;
  const draftInPast = !!draftInstant && draftInstant.getTime() < Date.now();

  // Assignee
  const ownerField = (
    <div className="flex items-start gap-3">
      <UserIcon className="text-muted-foreground mt-2 size-4" />
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-xs">Owner</p>
        <Select
          value={assignedToId ?? UNASSIGNED}
          onValueChange={saveAssignee}
          disabled={savingAssignee || ownerLocked}
        >
          <SelectTrigger className="mt-1 h-8 w-full">
            <SelectValue placeholder="Unassigned" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
            {ownerOptions.map((u) => (
              <SelectItem key={u.id} value={u.id}>
                {u.name ?? "Unnamed"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );

  // Area: where in Bengaluru; drives area-based allocation.
  const areaField = (
    <div className="flex items-start gap-3">
      <MapPinIcon className="text-muted-foreground mt-2 size-4" />
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-xs">Area</p>
        <Select value={area ?? NO_AREA} onValueChange={saveArea} disabled={savingArea || !canEdit}>
          <SelectTrigger className="mt-1 h-8 w-full" aria-label="Area">
            <SelectValue placeholder="Not known" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_AREA}>Not known</SelectItem>
            {LEAD_AREAS.map((a) => (
              <SelectItem key={a.key} value={a.key}>
                {a.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );

  // Next follow-up: a date AND a time, in India time. The old picker saved a
  // date only, so "call at 5 PM" could not be recorded.
  const followUpField = (
    <div className="flex items-start gap-3">
      <ClockIcon className="text-muted-foreground mt-2 size-4" />
      <div className="min-w-0 flex-1">
        {bar ? (
          <p className="flex items-center gap-2 text-muted-foreground text-xs">
            Next follow-up
            {followUpOverdue && (
              <Badge variant="outline" className="border-destructive/20 bg-destructive/10 px-1.5 py-0 font-medium text-destructive">
                Overdue
              </Badge>
            )}
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">Next follow-up</p>
        )}
        <Popover open={followUpOpen} onOpenChange={openFollowUp}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              disabled={savingFollowUp || !canEdit}
              className={cn(
                "mt-1 h-8 w-full justify-start text-left font-normal",
                !followUp && "text-muted-foreground",
                followUpOverdue && "border-destructive/50 text-destructive"
              )}
            >
              {savingFollowUp ? (
                <Loader2Icon className="mr-2 size-4 animate-spin" />
              ) : (
                <CalendarIcon className="mr-2 size-4" />
              )}
              {followUp ? formatFollowUp(followUp) : "Set date and time"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <div className="flex flex-wrap gap-1 border-b p-2">
              {quickFollowUpDays().map((q) => (
                <Button
                  key={q.label}
                  type="button"
                  size="sm"
                  variant={draftDay === q.dateKey ? "default" : "outline"}
                  className="h-7 px-2 text-xs"
                  onClick={() => setDraftDay(q.dateKey)}
                >
                  {q.label}
                </Button>
              ))}
            </div>
            <Calendar
              // Re-mount on a new day so the calendar opens on that month
              // (react-day-picker ignores `selected` when picking the month).
              key={draftDay ?? "none"}
              defaultMonth={draftDay ? localDateOf(draftDay) : undefined}
              mode="single"
              selected={draftDay ? localDateOf(draftDay) : undefined}
              onSelect={(d) => d && setDraftDay(dateKeyOfLocal(d))}
            />
            <div className="space-y-2 border-t p-2">
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground text-xs">Time*</span>
                <Select value={draftTime} onValueChange={setDraftTime}>
                  <SelectTrigger className="h-8 flex-1" aria-label="Follow-up time">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {FOLLOW_UP_TIME_SLOTS.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {draftInPast && (
                <p className="text-destructive text-xs">That time has already passed. Pick a later time.</p>
              )}
              <Button
                type="button"
                size="sm"
                className="w-full"
                disabled={!draftDay || draftInPast || savingFollowUp}
                onClick={() => {
                  if (!draftInstant) return;
                  // The popover may have sat open past the chosen slot.
                  if (draftInstant.getTime() < Date.now()) {
                    toast.error("That time has already passed. Pick a later time.");
                    return;
                  }
                  saveFollowUp(draftInstant);
                }}
              >
                {draftInstant ? `Save: ${formatFollowUp(draftInstant)}` : "Pick a date"}
              </Button>
              {followUp && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  onClick={() => saveFollowUp(undefined)}
                >
                  Clear follow-up
                </Button>
              )}
            </div>
          </PopoverContent>
        </Popover>
        {bar && canEdit && (
          <div
            className="mt-2 flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={`Quick follow-up at ${DEFAULT_TIME_LABEL}`}
          >
            {FOLLOW_UP_CHIPS.map((c) => (
              <Button
                key={c.label}
                type="button"
                size="sm"
                variant="outline"
                className="h-8 rounded-full px-2.5 text-xs sm:h-7"
                disabled={savingFollowUp}
                onClick={() => {
                  // The day is taken now, not when the page was drawn.
                  const [h, m] = DEFAULT_FOLLOW_UP_TIME.split(":").map(Number);
                  saveFollowUp(istAt(istDateKeyOf(new Date(), c.days), h, m), { undoable: true });
                }}
              >
                {c.label}
              </Button>
            ))}
            <span className="text-xs text-muted-foreground" aria-hidden>
              at {DEFAULT_TIME_LABEL}
            </span>
          </div>
        )}
      </div>
    </div>
  );

  if (bar) {
    return (
      <div className="grid gap-3 sm:grid-cols-3">
        {followUpField}
        {ownerField}
        {areaField}
      </div>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {ownerField}
      {areaField}
      {followUpField}
    </div>
  );
}
