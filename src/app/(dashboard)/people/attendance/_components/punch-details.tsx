"use client";

// What was captured at a punch: photo, time, place. Used after a punch, on a day
// in My Attendance, and in HR's register. The photos are fetched one day at a
// time (getPunchDetails), never with the lists.

import * as React from "react";
import { ExternalLink, ImageOff, Loader2, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { StatusPill } from "@/components/shared/status-pill";
import { cn } from "@/lib/utils";
import { getPunchDetails, type PunchDetailsData, type PunchSide } from "@/actions/hr-attendance.actions";
import { LOOK_LABEL } from "@/lib/ui/workspace-look";

function istTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
}
function prettyDay(day: string): string {
  return new Date(`${day}T00:00:00.000Z`).toLocaleDateString("en-IN", {
    weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

/** A punch photo that opens larger on the page. (A link to the photo itself
 *  can't work: browsers refuse to open a stored photo as its own tab.) */
export function PunchPhoto({ src, label, className }: { src: string; label: string; className?: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={`Enlarge ${label.toLowerCase()}`} className="block shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={label} className={cn("rounded-lg border object-cover", className ?? "size-20")} />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription className="sr-only">The photo, larger.</DialogDescription>
          </DialogHeader>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={label} className="mx-auto max-h-[70vh] w-auto max-w-full rounded-lg" />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Side({ label, side }: { label: "Check-in" | "Check-out"; side: PunchSide }) {
  return (
    <div className="flex min-w-0 gap-3 rounded-xl border bg-muted/40 p-2.5">
      {side.photo ? (
        <PunchPhoto src={side.photo} label={`${label} photo`} className="h-24 w-20" />
      ) : (
        <div className="grid h-24 w-20 shrink-0 place-content-center justify-items-center gap-1 rounded-lg border border-dashed text-meta text-muted-foreground">
          <ImageOff className="size-4" /> No photo
        </div>
      )}
      <div className="min-w-0 space-y-1 text-detail">
        <div className={LOOK_LABEL}>{label}</div>
        <div className="numeric text-copy font-semibold leading-none">{istTime(side.at)}</div>
        <div className="flex flex-wrap items-center gap-1.5">
          {side.siteName && <span className="break-words">{side.siteName}</span>}
          {side.verified === true && <StatusPill size="xs" hue="emerald" label="At the office" />}
          {side.verified === false && <StatusPill size="xs" hue="amber" label="Location not verified" />}
        </div>
        {side.lat != null && side.lng != null && (
          <a
            href={`https://www.google.com/maps?q=${side.lat},${side.lng}`}
            target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            <MapPin className="size-3.5" /> On map{side.accuracyM != null && ` (±${Math.round(side.accuracyM)} m)`} <ExternalLink className="size-3" />
          </a>
        )}
      </div>
    </div>
  );
}

const AWAY_LABEL: Record<string, string> = {
  PENDING: "waiting for approval", APPROVED: "approved", REJECTED: "rejected",
};

/** Fetches and shows one day's punches. `employeeId` only for HR; without it, my own day.
 *  `version` changes when there is something new to fetch. */
export function PunchDetails({ day, employeeId, version = "" }: { day: string; employeeId?: string; version?: string }) {
  const [state, setState] = React.useState<{ key: string; data: PunchDetailsData | null; error: string | null } | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const dayKey = `${employeeId ?? "me"}:${day}`;

  React.useEffect(() => {
    let live = true;
    getPunchDetails({ day, employeeId })
      .then((r) => { if (live) setState(r.success ? { key: dayKey, data: r.data, error: null } : { key: dayKey, data: null, error: r.error }); })
      .catch(() => { if (live) setState({ key: dayKey, data: null, error: "Couldn't load the photo and place." }); });
    return () => { live = false; };
  }, [day, employeeId, dayKey, version, attempt]);

  // Another day's answer is never shown for this one.
  if (!state || state.key !== dayKey) {
    return <p className="flex items-center gap-1.5 text-detail text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> Loading photo and place…</p>;
  }
  if (state.error) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-detail text-destructive">
        {state.error}
        <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
      </div>
    );
  }
  const d = state.data;
  if (!d || (!d.checkIn && !d.checkOut)) {
    return <p className="text-detail text-muted-foreground">No check-in or check-out on this day.</p>;
  }
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
        {d.checkIn && <Side label="Check-in" side={d.checkIn} />}
        {d.checkOut && <Side label="Check-out" side={d.checkOut} />}
      </div>
      {d.awayReason && (
        <p className="break-words text-detail text-muted-foreground">
          Away from office{d.awayStatus && AWAY_LABEL[d.awayStatus] ? `, ${AWAY_LABEL[d.awayStatus]}` : ""}: <span className="text-foreground">{d.awayReason}</span>
        </p>
      )}
    </div>
  );
}

export interface PunchDay { day: string; employeeId?: string; name?: string }

/** One day's punches in a dialog, for tables. */
export function PunchDetailsDialog({ target, onClose }: { target: PunchDay | null; onClose: () => void }) {
  return (
    <Dialog open={!!target} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{target?.name ?? "My attendance"}</DialogTitle>
          <DialogDescription>{target ? prettyDay(target.day) : ""}</DialogDescription>
        </DialogHeader>
        {target && <PunchDetails day={target.day} employeeId={target.employeeId} />}
      </DialogContent>
    </Dialog>
  );
}
