"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Camera, ImagePlus, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { removeMyPhoto, saveMyPhoto } from "@/actions/staff-photo.actions";
import { STAFF_PHOTO_MAX_PICK_BYTES, STAFF_PHOTO_SIZE, clampCrop, cropRect, cropScale, startCrop, type CropView } from "@/lib/staff-photo/photo";

const BOX = 256;
const MAX_ZOOM = 4;

/** Open the picked file as a picture the browser can draw. */
function openPhoto(file: File): Promise<{ img: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.naturalWidth && img.naturalHeight ? resolve({ img, url }) : (URL.revokeObjectURL(url), reject(new Error("empty"))));
    img.onerror = () => (URL.revokeObjectURL(url), reject(new Error("unreadable")));
    img.src = url;
  });
}

/** Cut out the chosen square. Drawing it again also drops the photo's hidden location data. */
function cutOut(img: HTMLImageElement, view: CropView): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = STAFF_PHOTO_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, STAFF_PHOTO_SIZE, STAFF_PHOTO_SIZE);
  ctx.imageSmoothingQuality = "high";
  const { sx, sy, size } = cropRect(view);
  ctx.drawImage(img, sx, sy, size, size, 0, 0, STAFF_PHOTO_SIZE, STAFF_PHOTO_SIZE);
  return canvas.toDataURL("image/jpeg", 0.86);
}

/** `footer`: one quiet link under the card's note (the design's "Security & 2FA"). */
export function ProfilePhoto({ name, image, subtitle, footer }: { name: string; image: string | null; subtitle: string; footer?: React.ReactNode }) {
  const router = useRouter();
  const { update } = useSession();
  const input = React.useRef<HTMLInputElement>(null);
  const camera = React.useRef<HTMLInputElement>(null);
  const drag = React.useRef<{ id: number; x: number; y: number } | null>(null);
  const [picked, setPicked] = React.useState<{ img: HTMLImageElement; url: string } | null>(null);
  const [view, setView] = React.useState<CropView | null>(null);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const initials = name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2) || "?";

  function close() {
    if (picked) URL.revokeObjectURL(picked.url);
    drag.current = null;
    setPicked(null);
    setView(null);
    setError(null);
  }

  async function onPick(file: File | undefined) {
    for (const i of [input.current, camera.current]) if (i) i.value = ""; // so the same photo can be picked again
    if (!file) return;
    setError(null);
    if (file.size > STAFF_PHOTO_MAX_PICK_BYTES) return void toast.error("That photo is over 30 MB. Please choose a smaller one.");
    try {
      const p = await openPhoto(file);
      setPicked(p);
      setView(startCrop(p.img.naturalWidth, p.img.naturalHeight, BOX));
    } catch {
      toast.error("That file can't be opened as a photo. Please choose a JPG or PNG.");
    }
  }

  /** The menus read the photo from the sign-in, so refresh that and the page. */
  async function refreshEverywhere() {
    await update({}).catch(() => null);
    router.refresh();
  }

  async function save() {
    if (!picked || !view) return;
    setBusy(true);
    setError(null);
    try {
      const res = await saveMyPhoto(cutOut(picked.img, view));
      if (!res.success) return setError(res.error);
      close();
      toast.success("Your photo is saved.");
      await refreshEverywhere();
    } catch {
      setError("The photo couldn't be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await removeMyPhoto();
      if (!res.success) return setError(res.error);
      setConfirmRemove(false);
      toast.success("Your photo is removed.");
      await refreshEverywhere();
    } catch {
      setError("The photo couldn't be removed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const move = (dx: number, dy: number) => setView((v) => v && clampCrop({ ...v, x: v.x + dx, y: v.y + dy }));
  const scale = view ? cropScale(view) : 1;

  return (
    <section className={`${LOOK_CARD} flex flex-col items-center gap-5 p-[15px] text-center sm:flex-row sm:p-[22px] sm:text-left lg:flex-col lg:justify-center lg:py-8 lg:text-center`} aria-label="Profile photo">
      <Avatar className="size-28 ring-1 ring-border/60">
        <AvatarImage src={image || undefined} alt={`${name}'s photo`} className="object-cover" />
        <AvatarFallback className="bg-primary/10 text-h2 font-semibold text-primary">{initials}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 lg:flex-none">
        <p className="break-words font-serif text-[24px] font-[540] leading-tight tracking-[-0.03em] text-foreground">{name}</p>
        {subtitle && <p className="mt-0.5 text-body text-muted-foreground">{subtitle}</p>}
        <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start lg:justify-center">
          <button type="button" className={`${LOOK_BUTTON_MAIN} max-sm:w-full`} onClick={() => input.current?.click()} disabled={busy}>
            <ImagePlus className="size-4" aria-hidden /> {image ? "Change photo" : "Add your photo"}
          </button>
          {/* Phones and tablets only: some open just the gallery for the button above.
              cn() lets `hidden` replace the button's own inline-flex. */}
          <button type="button" className={cn(LOOK_BUTTON, "hidden max-sm:flex-1 pointer-coarse:inline-flex")} onClick={() => camera.current?.click()} disabled={busy}>
            <Camera className="size-4 text-primary" aria-hidden /> Take a photo
          </button>
          {image && (
            <button type="button" className={`${LOOK_BUTTON} max-sm:flex-1`} onClick={() => setConfirmRemove(true)} disabled={busy}>
              <Trash2 className="size-4 text-destructive" aria-hidden /> Remove
            </button>
          )}
        </div>
        <p className="mt-3 text-detail text-muted-foreground">Only signed-in staff can see it.</p>
        {footer && <div className="mt-3">{footer}</div>}
        {/* Naming the types makes an iPhone hand over a JPG instead of its own format. */}
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-hidden tabIndex={-1} data-testid="photo-input" onChange={(e) => void onPick(e.target.files?.[0])} />
        <input ref={camera} type="file" accept="image/jpeg,image/png,image/webp" capture="user" className="hidden" aria-hidden tabIndex={-1} onChange={(e) => void onPick(e.target.files?.[0])} />
      </div>

      <Dialog open={!!picked} onOpenChange={(o) => !o && !busy && close()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Fit your face in the circle</DialogTitle>
            <DialogDescription>Drag the photo to move it. Use the slider to zoom.</DialogDescription>
          </DialogHeader>
          {picked && view && (
            <div className="flex flex-col items-center gap-4">
              <div
                role="group"
                tabIndex={0}
                aria-label="Photo position. Use the arrow keys to move it."
                className="relative cursor-grab touch-none select-none overflow-hidden rounded-2xl bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary active:cursor-grabbing"
                style={{ width: BOX, height: BOX }}
                onPointerDown={(e) => {
                  if (drag.current) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
                }}
                onPointerMove={(e) => {
                  const d = drag.current;
                  if (!d || d.id !== e.pointerId) return;
                  move(e.clientX - d.x, e.clientY - d.y);
                  drag.current = { id: d.id, x: e.clientX, y: e.clientY };
                }}
                onPointerUp={(e) => { if (drag.current?.id === e.pointerId) drag.current = null; }}
                onPointerCancel={(e) => { if (drag.current?.id === e.pointerId) drag.current = null; }}
                onKeyDown={(e) => {
                  const step = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
                  if (!step) return;
                  e.preventDefault();
                  move(step[0], step[1]);
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={picked.url}
                  alt="Your photo"
                  draggable={false}
                  className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
                  style={{
                    width: view.width * scale,
                    height: view.height * scale,
                    transform: `translate(calc(-50% + ${view.x}px), calc(-50% + ${view.y}px))`,
                  }}
                />
                <div aria-hidden className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_999px_rgb(0_0_0/0.45)] ring-2 ring-white/90" />
              </div>
              <label className="flex w-64 items-center gap-3 text-detail text-muted-foreground">
                Zoom
                <input
                  type="range" min={1} max={MAX_ZOOM} step={0.01} value={view.zoom}
                  className="h-8 min-w-0 flex-1 accent-primary"
                  onChange={(e) => {
                    const zoom = Number(e.target.value);
                    // Keep what is in the middle in the middle.
                    setView((v) => v && clampCrop({ ...v, zoom, x: (v.x * zoom) / v.zoom, y: (v.y * zoom) / v.zoom }));
                  }}
                />
              </label>
              {error && <p role="alert" className="text-body text-destructive">{error}</p>}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="button" onClick={() => void save()} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} Save photo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmRemove} onOpenChange={(o) => { if (!busy) { setConfirmRemove(o); setError(null); } }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Remove your photo?</DialogTitle>
            <DialogDescription>Your initials will show instead. You can add a photo again any time.</DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-body text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => { setConfirmRemove(false); setError(null); }} disabled={busy}>Keep it</Button>
            <Button type="button" variant="destructive" onClick={() => void remove()} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
