// ============================================================
// Staff profile photos: the pure rules, shared by the browser and the server.
//
// The picture is stored in StaffPhoto. Everything else in the app reads
// User.image (menus, tasks, activity) or Employee.photoUrl (People pages,
// attendance review), and both hold only the short address below.
// ============================================================

/** The saved picture is a square of this many pixels. */
export const STAFF_PHOTO_SIZE = 512;
/** A 512px JPEG is well under 200 KB; anything near this is not from our page. */
export const STAFF_PHOTO_MAX_BYTES = 600_000;
/** The original a person may pick, before it is cropped in the browser. */
export const STAFF_PHOTO_MAX_PICK_BYTES = 30_000_000;

const PREFIX = "/api/staff-photo/";

export function staffPhotoUrl(userId: string, version: string): string {
  return `${PREFIX}${encodeURIComponent(userId)}?v=${encodeURIComponent(version)}`;
}

export function isStaffPhotoUrl(value: string | null | undefined): boolean {
  return !!value && value.startsWith(PREFIX);
}

/**
 * What may go into the sign-in cookie as the person's picture. The cookie has
 * a hard size limit at the web server, and a picture (or a very long link)
 * inside it would stop that person opening the app at all.
 */
export function cookieSafeImage(value: string | null | undefined): string | null {
  if (!value || value.length > 500 || /^data:/i.test(value)) return null;
  return value;
}

export type PhotoMime = "image/jpeg" | "image/png" | "image/webp";

/** What the first bytes say the file is; null for anything but a photo. */
export function sniffPhoto(b: Uint8Array): PhotoMime | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

// ---------------------------------------------------------------- cropping

export interface CropView {
  /** The photo's own size. */
  width: number;
  height: number;
  /** The square the person sees it through. */
  box: number;
  /** 1 = the photo just fills the square. */
  zoom: number;
  /** How far the photo is moved from the middle, in on-screen pixels. */
  x: number;
  y: number;
}

/** On-screen pixels per photo pixel. */
export function cropScale(v: Pick<CropView, "width" | "height" | "box" | "zoom">): number {
  return Math.max(v.box / v.width, v.box / v.height) * v.zoom;
}

/** Keep the photo covering the whole square, whatever was dragged or zoomed. */
export function clampCrop(v: CropView): CropView {
  const s = cropScale(v);
  const maxX = Math.max(0, (v.width * s - v.box) / 2);
  const maxY = Math.max(0, (v.height * s - v.box) / 2);
  return { ...v, x: Math.min(maxX, Math.max(-maxX, v.x)), y: Math.min(maxY, Math.max(-maxY, v.y)) };
}

/** Where a new photo starts. In a tall photo the face is in the upper part. */
export function startCrop(width: number, height: number, box: number): CropView {
  const v: CropView = { width, height, box, zoom: 1, x: 0, y: 0 };
  const maxY = Math.max(0, (height * cropScale(v) - box) / 2);
  return { ...v, y: maxY * 0.5 };
}

/** The square of the photo to keep, in the photo's own pixels. */
export function cropRect(view: CropView): { sx: number; sy: number; size: number } {
  const v = clampCrop(view);
  const s = cropScale(v);
  const size = v.box / s;
  return { sx: v.width / 2 - v.x / s - size / 2, sy: v.height / 2 - v.y / s - size / 2, size };
}
