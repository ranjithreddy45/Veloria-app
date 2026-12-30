"use client";

// Photo + location punch (attendance_guard). A live photo from the camera (no
// gallery), the location, and the server's clock stamped onto the photo. The
// server re-checks everything; this screen only makes it easy to get right.

import * as React from "react";
import { Camera, Loader2, MapPin, RefreshCw, LogIn, LogOut, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

export interface PunchSession { token: string; serverNowMs: number; name: string; minAwayReason: number }
export interface PunchPayload {
  lat?: number; lng?: number; accuracyM?: number; selfieUrl: string; token: string; deviceId: string; awayReason?: string;
}
type PunchResult =
  | { success: true; data: { awayPending?: boolean; flagged: boolean } }
  | { success: false; error: string; code?: string; why?: string };

interface Fix { lat: number; lng: number; accuracyM: number }

const PHOTO_WIDTH = 480;

/** A random id this browser keeps, so one phone punching for two people shows up. */
export function punchDeviceId(): string {
  const KEY = "vg-punch-device";
  try {
    let id = localStorage.getItem(KEY);
    if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
      id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return `d-${Date.now().toString(36)}-nostore`;
  }
}

function istStamp(ms: number): string {
  return new Date(ms).toLocaleString("en-IN", {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
    hour12: true, timeZone: "Asia/Kolkata",
  }) + " IST";
}

export function PunchCameraDialog({
  open, onOpenChange, kind, session, submit, onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  kind: "IN" | "OUT";
  session: PunchSession | null;
  submit: (p: PunchPayload) => Promise<PunchResult>;
  onDone: (msg: string) => void;
}) {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const [camError, setCamError] = React.useState<string | null>(null);
  const [ready, setReady] = React.useState(false);
  const [photo, setPhoto] = React.useState<string | null>(null);
  const [fix, setFix] = React.useState<Fix | null>(null);
  const [geoError, setGeoError] = React.useState<string | null>(null);
  const [away, setAway] = React.useState<{ why: string } | null>(null);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Server clock = the server's time when the session opened + time since then here.
  const openedAtLocal = React.useRef(0);

  const stopCamera = React.useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setReady(false);
  }, []);

  const startCamera = React.useCallback(async () => {
    setCamError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCamError("This browser can't open the camera. Use Chrome or Safari on your phone.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 960 } }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setReady(true);
    } catch {
      setCamError("The camera is blocked. Allow the camera for this site (tap the lock or ⓘ next to the address), then try again.");
    }
  }, []);

  // Open: reset, start the camera and watch the location. Close: stop both.
  React.useEffect(() => {
    if (!open) { stopCamera(); return; }
    openedAtLocal.current = Date.now();
    setPhoto(null); setAway(null); setReason(""); setError(null); setFix(null); setGeoError(null);
    void startCamera();
    let watch: number | null = null;
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      watch = navigator.geolocation.watchPosition(
        (p) => {
          setGeoError(null);
          setFix((prev) => {
            const next = { lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy };
            // Keep the best fix seen so far.
            return prev && prev.accuracyM <= next.accuracyM ? prev : next;
          });
        },
        () => setGeoError("Location is blocked. Allow location for this site, with Precise location on, then try again."),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
      );
    } else {
      setGeoError("This browser can't share your location.");
    }
    return () => {
      if (watch != null) navigator.geolocation.clearWatch(watch);
      stopCamera();
    };
  }, [open, startCamera, stopCamera]);

  function serverNow(): number {
    return (session?.serverNowMs ?? Date.now()) + (Date.now() - openedAtLocal.current);
  }

  function capture() {
    const v = videoRef.current;
    if (!v || !session) return;
    // A camera that isn't sending a real picture yet (or a fake one) can't be used.
    if (v.videoWidth < 160 || v.videoHeight < 160) {
      setError("The camera isn't sending a picture yet. Wait a second and try again.");
      return;
    }
    setError(null);
    const w = PHOTO_WIDTH;
    const h = Math.round((v.videoHeight / v.videoWidth) * w);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, w, h);
    // The stamp: name, server time, place. Burned into the photo.
    const lines = [
      `${session.name} · ${kind === "IN" ? "Check-in" : "Check-out"}`,
      istStamp(serverNow()),
      fix ? `${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)} ±${Math.round(fix.accuracyM)} m` : "Location: waiting",
    ];
    const band = 20 * lines.length + 12;
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(0, h - band, w, band);
    ctx.fillStyle = "#fff";
    ctx.font = "600 15px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
    ctx.textBaseline = "top";
    lines.forEach((t, i) => ctx.fillText(t, 10, h - band + 7 + i * 20, w - 20));
    setPhoto(c.toDataURL("image/jpeg", 0.7));
    stopCamera();
  }

  function retake() {
    setPhoto(null); setAway(null); setError(null);
    void startCamera();
  }

  async function send() {
    if (!photo || !session) return;
    setBusy(true); setError(null);
    const res = await submit({
      lat: fix?.lat, lng: fix?.lng, accuracyM: fix?.accuracyM, selfieUrl: photo,
      token: session.token, deviceId: punchDeviceId(),
      awayReason: away ? reason.trim() : undefined,
    });
    setBusy(false);
    if (res.success) {
      const verb = kind === "IN" ? "Checked in" : "Checked out";
      onDone(res.data.awayPending ? `${verb}. You're away from the office, so HR approves this day after checking with your manager.` : `${verb} at the office ✓`);
      onOpenChange(false);
      return;
    }
    if (res.code === "AWAY_REASON_NEEDED") { setAway({ why: res.why ?? "" }); return; }
    if (res.code === "PHOTO_REUSED") { setError(res.error); retake(); return; }
    setError(res.error);
  }

  const minReason = session?.minAwayReason ?? 10;
  const canSend = !!photo && !!fix && !busy && (!away || reason.trim().length >= minReason);
  const poorFix = fix && fix.accuracyM > 100;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{kind === "IN" ? "Check in" : "Check out"}</DialogTitle>
          <DialogDescription>Take a photo of yourself. Your location and the time are added to it.</DialogDescription>
        </DialogHeader>

        <div className="relative overflow-hidden rounded-xl bg-black">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt="Your punch photo" className="mx-auto block max-h-[50vh] w-auto max-w-full" />
          ) : (
            <video ref={videoRef} playsInline muted className="mx-auto block aspect-[3/4] max-h-[50vh] w-full -scale-x-100 object-cover" />
          )}
          {!photo && !ready && !camError && (
            <div className="absolute inset-0 grid place-items-center text-white/80"><Loader2 className="size-6 animate-spin" /></div>
          )}
          {camError && (
            <div className="absolute inset-0 grid place-items-center p-4 text-center text-body text-white">{camError}</div>
          )}
        </div>

        <div className="space-y-1 text-detail">
          {geoError ? (
            <p className="flex items-start gap-1.5 text-destructive"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" />{geoError}</p>
          ) : fix ? (
            <p className={`flex items-center gap-1.5 ${poorFix ? "text-warning" : "text-muted-foreground"}`}>
              <MapPin className="size-3.5" /> Location found, accurate to ±{Math.round(fix.accuracyM)} m
              {poorFix && " (rough: step near a window or outside for a better fix)"}
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> Finding your location…</p>
          )}
        </div>

        {away && (
          <div className="space-y-2 rounded-xl bg-warning/10 p-3 ring-1 ring-inset ring-warning/25">
            <p className="text-body font-medium text-warning">You&apos;re not at your office location.</p>
            {away.why && <p className="text-detail text-muted-foreground">{away.why}</p>}
            <Label htmlFor="away-reason" className="text-detail">Where are you, and why? HR checks with your manager, then approves this day.</Label>
            <Textarea id="away-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Site visit at the Hosa Road hall for the Sharma wedding setup" />
            {reason.trim().length > 0 && reason.trim().length < minReason && (
              <p className="text-meta text-muted-foreground">A little more, please.</p>
            )}
          </div>
        )}

        {error && <p className="text-body text-destructive">{error}</p>}

        <DialogFooter className="gap-2 sm:gap-2">
          {photo ? (
            <>
              <Button variant="outline" onClick={retake} disabled={busy} className="gap-1.5"><RefreshCw className="size-4" /> Retake</Button>
              <Button onClick={send} disabled={!canSend} className="gap-1.5">
                {busy ? <Loader2 className="size-4 animate-spin" /> : kind === "IN" ? <LogIn className="size-4" /> : <LogOut className="size-4" />}
                {away ? "Send for approval" : kind === "IN" ? "Check in" : "Check out"}
              </Button>
            </>
          ) : (
            <Button onClick={capture} disabled={!ready || !fix} className="h-12 w-full gap-1.5 text-copy">
              <Camera className="size-5" /> {fix ? "Take photo" : "Waiting for location…"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
