"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { ShieldCheck, ShieldAlert, Loader2, MapPin, ExternalLink, X, Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import { istWallClock } from "@/lib/india-time";
import { PunchPhoto } from "../../_components/punch-details";
import { reviewPunch, type FlaggedPunch, type AttendanceDecisionRow } from "@/actions/hr-attendance.actions";
import { LOOK_CARD, LOOK_THEAD_ROW } from "@/lib/ui/workspace-look";

/** Format the punch date treating the ISO string as a UTC calendar day (records
 *  are @db.Date, UTC-midnight) so it never shifts across the runtime timezone. */
function fmtUtcDate(iso: string): string {
  const d = new Date(iso);
  const cal = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return format(cal, "EEE, d MMM yyyy");
}

/** Clock time rendered in IST (fixed +5:30) regardless of runtime timezone. */
function fmtIstTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata",
  });
}

/** A verification chip whose hue reflects trust: verified/emerald, unverified/amber, no-geo/slate. */
function VerifyChip({ label, verified }: { label: string; verified: boolean | null }) {
  const hue: Hue = verified === true ? "emerald" : verified === false ? "amber" : "slate";
  const state = verified === true ? "Verified" : verified === false ? "Unverified" : "No geo";
  return <StatusPill size="xs" hue={hue} label={`${label} ${state}`} />;
}

export function FlaggedQueue({ punches, canClear }: { punches: FlaggedPunch[]; canClear: boolean }) {
  if (punches.length === 0) {
    return (
      <div className={LOOK_CARD}>
        <EmptyState
          tone="success"
          icon={<ShieldCheck />}
          title="Nothing waiting for review"
          description="Every punch is verified, and nothing is waiting for approval."
        />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {punches.map((p) => (
        <FlaggedCard key={p.id} punch={p} canClear={canClear} />
      ))}
    </div>
  );
}

function Photo({ src, label }: { src: string | null; label: string }) {
  if (!src) {
    return (
      <div className="grid size-20 place-items-center rounded-lg border border-dashed text-center text-meta text-muted-foreground">
        No {label.toLowerCase()}
      </div>
    );
  }
  return (
    <div>
      <PunchPhoto src={src} label={label} />
      <span className="mt-1 block text-center text-meta text-muted-foreground">{label}</span>
    </div>
  );
}

function FlaggedCard({ punch, canClear }: { punch: FlaggedPunch; canClear: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState<null | "APPROVED" | "REJECTED">(null);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const hasCoords = punch.lat != null && punch.lng != null;
  const hasOutCoords = punch.checkOutLat != null && punch.checkOutLng != null;
  const accuracyHigh = punch.accuracyM != null && punch.accuracyM > 100;
  const away = punch.awayStatus === "PENDING";
  const mayAct = canClear && punch.canDecide;

  async function decide() {
    if (!open) return;
    setBusy(true);
    const res = await reviewPunch(punch.id, open, note.trim() || undefined);
    setBusy(false);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success(open === "REJECTED" ? "Rejected: the day is marked absent." : away ? "Approved." : "Flag cleared.");
    setOpen(null);
    setNote("");
    router.refresh();
  }

  return (
    <div className={`${LOOK_CARD} p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={`/people/${punch.employeeId}`} className="font-medium hover:underline">
              {punch.name}
            </Link>
            <span className="text-detail text-muted-foreground">{punch.empCode}</span>
            <span className="text-detail text-muted-foreground">·</span>
            <span className="text-body text-muted-foreground">{fmtUtcDate(punch.date)}</span>
            {away && <StatusPill size="xs" hue="amber" label="Away: waiting for approval" />}
          </div>

          {/* Why it's flagged — the headline of the card. */}
          <div className="flex items-start gap-2 rounded-lg bg-warning/10 px-2.5 py-1.5 text-body text-warning ring-1 ring-inset ring-warning/20">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" />
            <span>{punch.flagReason ?? "Needs review."}</span>
          </div>

          {away && (
            <p className="text-body text-foreground">
              {punch.managerName
                ? <>Check with their manager, <span className="font-medium">{punch.managerName}</span>, before you decide.</>
                : "No manager is set for this person. Check with someone who knows about the visit before you decide."}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body text-muted-foreground">
            <span>In: <span className="text-foreground">{fmtIstTime(punch.checkInAt)}</span></span>
            <span>Out: <span className="text-foreground">{fmtIstTime(punch.checkOutAt)}</span></span>
            <span>Site: <span className="text-foreground">{punch.siteName ?? "—"}</span></span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <VerifyChip label="In" verified={punch.locationVerified} />
            <VerifyChip label="Out" verified={punch.checkOutVerified} />
            {punch.accuracyM != null && (
              <span
                className={cn(
                  "inline-flex items-center rounded-full px-2 py-0.5 text-meta font-medium ring-1 ring-inset",
                  accuracyHigh
                    ? "bg-warning/10 text-warning ring-warning/20"
                    : "bg-muted text-muted-foreground ring-border"
                )}
              >
                ±{Math.round(punch.accuracyM)}m
              </span>
            )}
            {hasCoords && (
              <a
                href={`https://www.google.com/maps?q=${punch.lat},${punch.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-detail font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                <MapPin className="size-3.5" /> In on map <ExternalLink className="size-3" />
              </a>
            )}
            {hasOutCoords && (
              <a
                href={`https://www.google.com/maps?q=${punch.checkOutLat},${punch.checkOutLng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-detail font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                <MapPin className="size-3.5" /> Out on map <ExternalLink className="size-3" />
              </a>
            )}
          </div>

          {(punch.selfieUrl || punch.checkOutSelfieUrl || punch.profilePhotoUrl) && (
            <div className="flex flex-wrap gap-3 pt-1">
              <Photo src={punch.profilePhotoUrl} label="Profile photo" />
              <Photo src={punch.selfieUrl} label="Check-in photo" />
              {punch.checkOutAt && <Photo src={punch.checkOutSelfieUrl} label="Check-out photo" />}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col items-end gap-2">
          {mayAct ? (
            <div className="flex gap-2">
              {away && (
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen("REJECTED")}>
                  <X className="size-3.5" /> Reject
                </Button>
              )}
              <Button variant={away ? "default" : "outline"} size="sm" className="gap-1.5" onClick={() => setOpen("APPROVED")}>
                {away ? <Check className="size-3.5" /> : <ShieldCheck className="size-3.5" />} {away ? "Approve" : "Clear flag"}
              </Button>
            </div>
          ) : canClear && punch.cannotDecideWhy ? (
            <p className="max-w-[15rem] text-right text-detail text-muted-foreground">{punch.cannotDecideWhy}</p>
          ) : null}
        </div>
      </div>

      <Dialog open={!!open} onOpenChange={(v) => { if (!v) setOpen(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{open === "REJECTED" ? "Reject this day" : away ? "Approve this day" : "Clear flag"}</DialogTitle>
            <DialogDescription>
              {open === "REJECTED"
                ? `${punch.name} on ${fmtUtcDate(punch.date)} will be marked absent. Say why; it is kept with the record.`
                : away && punch.managerName
                ? `Confirm you've checked with ${punch.managerName} and looked at ${punch.name}'s punch on ${fmtUtcDate(punch.date)}, including the photos.`
                : `Confirm you've looked at ${punch.name}'s punch on ${fmtUtcDate(punch.date)}, including the photos.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`clear-note-${punch.id}`}>{open === "REJECTED" ? "Why" : "Note (optional)"}</Label>
            <Textarea
              id={`clear-note-${punch.id}`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={open === "REJECTED" ? "e.g. Photo isn't the employee; no site visit that day." : "e.g. Confirmed with manager — genuine field visit."}
              rows={3}
            />
          </div>
          <DialogFooter showCloseButton>
            <Button onClick={decide} disabled={busy || (open === "REJECTED" && note.trim().length < 5)} variant={open === "REJECTED" ? "destructive" : "default"} className="gap-1.5">
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : open === "REJECTED" ? <X className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
              {open === "REJECTED" ? "Reject" : away ? "Approve" : "Clear flag"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Who decided what in the last 7 days. "Own" should always be zero. */
export function DecisionLog({ rows, byDecider }: { rows: AttendanceDecisionRow[]; byDecider: { decider: string; count: number }[] }) {
  if (rows.length === 0) return <p className="text-[13.5px] text-muted-foreground">No attendance decisions in the last 7 days.</p>;
  const own = rows.filter((r) => r.own).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {byDecider.map((d) => (
          <StatusPill key={d.decider} size="sm" hue="slate" label={`${d.decider}: ${d.count}`} />
        ))}
        <StatusPill size="sm" hue={own ? "rose" : "emerald"} label={own ? `${own} on their own attendance` : "None on their own attendance"} />
      </div>
      <div className={`${LOOK_CARD} overflow-x-auto`}>
        <table className="w-full text-body">
          <thead>
            <tr className={LOOK_THEAD_ROW}>
              <th className="px-4 py-2.5">When</th><th className="px-4 py-2.5">Who decided</th><th className="px-4 py-2.5">What</th>
              <th className="px-4 py-2.5">Whose day</th><th className="px-4 py-2.5">Note</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 100).map((r, i) => (
              <tr key={i} className={cn("border-t border-border", r.own && "bg-destructive/5")}>
                <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{format(istWallClock(r.at), "d MMM, h:mm a")}</td>
                <td className="px-4 py-2.5">{r.decider}</td>
                <td className="px-4 py-2.5">{r.kind}</td>
                <td className="px-4 py-2.5">{r.subject} <span className="text-muted-foreground">· {fmtUtcDate(r.date)}</span>{r.own && <span className="ml-1 font-medium text-destructive">(own)</span>}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{r.note ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
