"use client";

import * as React from "react";
import { Circle, Loader2 } from "lucide-react";
import { toast } from "sonner";

import {
  getMyAvailability,
  setMyAvailability,
  touchMyHeartbeat,
} from "@/actions/rep-availability.actions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { cn } from "@/lib/utils";
import { isStaffRole } from "@/lib/roles";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// ============================================================
// AvailabilityToggle — top-bar chip; the logged-in rep flips their own
// ONLINE/BUSY/AWAY/OFFLINE (self-service) and a heartbeat keeps lastSeenAt
// fresh so SMART routing keeps them eligible. Mounted in the dashboard shell.
// ============================================================

type Status = "ONLINE" | "BUSY" | "AWAY" | "OFFLINE";

const STATUS_META: Record<
  Status,
  { label: string; dot: string; text: string; /** On the dark top bar. */ onDark: string }
> = {
  ONLINE: {
    label: "Online",
    dot: "fill-emerald-500 text-emerald-500",
    text: "text-emerald-600 dark:text-emerald-400",
    onDark: "text-emerald-300",
  },
  BUSY: {
    label: "Busy",
    dot: "fill-amber-500 text-amber-500",
    text: "text-amber-600 dark:text-amber-400",
    onDark: "text-amber-300",
  },
  AWAY: {
    label: "Away",
    dot: "fill-slate-400 text-muted-foreground",
    text: "text-slate-500 dark:text-slate-400",
    onDark: "text-muted-foreground",
  },
  OFFLINE: {
    label: "Offline",
    dot: "fill-muted-foreground text-muted-foreground",
    text: "text-muted-foreground",
    onDark: "text-muted-foreground",
  },
};

const HEARTBEAT_MS = 2 * 60 * 1000; // every 2 min keeps lastSeenAt fresh

/**
 * `chip` (default): a pill button. `line`: one small line of text, for under
 * the person's name in the top bar; it carries its own larger hit area.
 */
export function AvailabilityToggle({ variant = "chip" }: { variant?: "chip" | "line" } = {}) {
  const { user } = useCurrentUser();
  const [status, setStatus] = React.useState<Status>("OFFLINE");
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  // Load current availability once we have a session.
  React.useEffect(() => {
    let active = true;
    if (!user?.id) return;
    getMyAvailability().then((res) => {
      if (active && res.success) {
        setStatus(res.data.status as Status);
      }
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [user?.id]);

  // Heartbeat: keep lastSeenAt fresh while the app is open so an active rep
  // isn't auto-marked OFFLINE and excluded from SMART routing.
  React.useEffect(() => {
    if (!user?.id) return;
    // Immediate ping on mount, then on an interval.
    touchMyHeartbeat().catch(() => {});
    const id = window.setInterval(() => {
      touchMyHeartbeat().catch(() => {});
    }, HEARTBEAT_MS);
    return () => window.clearInterval(id);
  }, [user?.id]);

  async function pick(next: Status) {
    if (next === status || saving) return;
    setSaving(true);
    const prev = status;
    setStatus(next);
    const res = await setMyAvailability(next);
    setSaving(false);
    if (!res.success) {
      setStatus(prev);
      toast.error(res.error || "Couldn't update availability");
      return;
    }
    setStatus(res.data.status as Status);
    toast.success(`You're now ${STATUS_META[res.data.status as Status].label}`);
  }

  // Hide entirely for non-staff users (no availability row concept).
  if (!user?.id || !isStaffRole(user.role)) return null;

  const meta = STATUS_META[status];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={
            variant === "line"
              ? cn(
                  "tap-exempt relative h-4 gap-1 rounded px-0 py-0 text-[11.5px] font-medium leading-none hover:bg-transparent hover:underline has-[>svg]:px-0 after:absolute after:inset-x-0 after:-bottom-2 after:top-0 after:content-['']",
                  meta.onDark
                )
              : cn(
                  "h-9 gap-1.5 rounded-full px-2.5 text-detail font-medium text-muted-foreground transition-colors duration-150 hover:bg-muted active:scale-[0.98]",
                  meta.text
                )
          }
          title="Set your routing availability"
        >
          {loading || saving ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <Circle className={cn(variant === "line" ? "size-2" : "size-2.5", meta.dot)} />
          )}
          <span className={variant === "line" ? undefined : "hidden sm:inline-block"}>{meta.label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-44">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Routing availability
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {(Object.keys(STATUS_META) as Status[]).map((s) => (
          <DropdownMenuItem
            key={s}
            className="cursor-pointer gap-2"
            onClick={() => pick(s)}
          >
            <Circle className={cn("size-2.5", STATUS_META[s].dot)} />
            <span>{STATUS_META[s].label}</span>
            {s === status && (
              <span className="ml-auto text-meta text-muted-foreground">
                current
              </span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
