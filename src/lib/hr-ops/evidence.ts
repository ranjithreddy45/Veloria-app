// ============================================================
// Evidence files — checked on the server from the bytes, not from what the
// browser claims. A file is accepted only when its declared type, the type in
// its data-URL header and its first bytes all agree, and the type is one of
// JPEG / PNG / WEBP / PDF. Anything else (HTML, SVG, scripts dressed as a
// PDF) is refused, so opening evidence can never run code in the app.
// Pure; unit-tested.
// ============================================================

export const EVIDENCE_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type EvidenceMime = (typeof EVIDENCE_MIME)[number];
export const EVIDENCE_MAX_FILES = 5;
export const EVIDENCE_MAX_ONE = 2_500_000;
export const EVIDENCE_MAX_CALL = 6_000_000;

export interface IncomingEvidence {
  fileName?: unknown;
  mimeType?: unknown;
  data?: unknown;
}

export interface CheckedEvidence {
  fileName: string;
  mimeType: EvidenceMime;
  data: string;
  sizeBytes: number;
}

function decodedBytes(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

/** The first bytes of a base64 payload. */
function head(b64: string, n: number): number[] {
  const chunk = b64.slice(0, Math.ceil((n * 4) / 3) + 4).replace(/[^A-Za-z0-9+/=]/g, "");
  const bin = typeof atob === "function" ? atob(chunk.slice(0, chunk.length - (chunk.length % 4))) : Buffer.from(chunk, "base64").toString("binary");
  return Array.from(bin.slice(0, n), (c) => c.charCodeAt(0));
}

/** What the bytes say the file is. */
export function sniffMime(b64: string): EvidenceMime | null {
  const b = head(b64, 12);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "application/pdf"; // %PDF
  return null;
}

export function checkEvidence(files: unknown): { ok: true; files: CheckedEvidence[] } | { ok: false; error: string } {
  if (!Array.isArray(files) || files.length === 0) return { ok: false, error: "Choose a file." };
  if (files.length > EVIDENCE_MAX_FILES) return { ok: false, error: `Attach up to ${EVIDENCE_MAX_FILES} files at a time.` };
  const out: CheckedEvidence[] = [];
  let total = 0;
  for (const raw of files as IncomingEvidence[]) {
    const fileName = typeof raw?.fileName === "string" && raw.fileName.trim() ? raw.fileName.trim().slice(0, 200) : "file";
    const declared = typeof raw?.mimeType === "string" ? raw.mimeType : "";
    const data = typeof raw?.data === "string" ? raw.data : "";
    const m = /^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(data);
    if (!m) return { ok: false, error: `${fileName} could not be read — try again.` };
    const headerMime = m[1].toLowerCase();
    const payload = m[2].replace(/\s+/g, "");
    if (!(EVIDENCE_MIME as readonly string[]).includes(declared) || headerMime !== declared) {
      return { ok: false, error: `${fileName} is not a JPG, PNG, WEBP or PDF.` };
    }
    if (sniffMime(payload) !== declared) return { ok: false, error: `${fileName} is not really a ${declared.split("/")[1].toUpperCase()} file.` };
    const sizeBytes = decodedBytes(payload);
    if (sizeBytes <= 0) return { ok: false, error: `${fileName} appears to be empty.` };
    if (sizeBytes > EVIDENCE_MAX_ONE) return { ok: false, error: `${fileName} is over 2.5MB — photograph it at a lower resolution or save it as a PDF.` };
    total += sizeBytes;
    out.push({ fileName, mimeType: declared as EvidenceMime, data: `data:${declared};base64,${payload}`, sizeBytes });
  }
  if (total > EVIDENCE_MAX_CALL) return { ok: false, error: "These files are over 6MB together — attach them in two goes." };
  return { ok: true, files: out };
}
