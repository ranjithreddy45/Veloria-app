// Client-side helpers for evidence files: read one for upload, open a stored one safely.

import { readImageAsDataUrl } from "@/lib/images/downscale-image";

const SAFE_TO_OPEN = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/**
 * Read a chosen file for upload. Large pictures are shrunk and may come back as
 * JPEG, so the declared type (and extension) follow the data actually sent —
 * the server checks the two agree.
 */
export async function readEvidenceFile(f: File): Promise<{ fileName: string; mimeType: string; data: string }> {
  const data = await readImageAsDataUrl(f);
  const m = /^data:([^;,]+)/.exec(data);
  const mimeType = m?.[1] ?? f.type;
  const fileName = mimeType === "image/jpeg" && f.type !== "image/jpeg" ? f.name.replace(/\.[^.]+$/, "") + ".jpg" : f.name;
  return { fileName, mimeType, data };
}

/**
 * Open a stored evidence file. The type comes from the server's record (checked
 * against the file's bytes on upload), never from the data-URL itself, and
 * anything outside the safe list is downloaded rather than opened.
 */
export function openEvidence(dataUrl: string, fileName: string, storedMime: string) {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const mime = SAFE_TO_OPEN.includes(storedMime) ? storedMime : "application/octet-stream";
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  if (mime === "application/octet-stream") {
    a.download = fileName;
  } else {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
