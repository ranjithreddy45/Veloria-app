// ============================================================
// KRA documents in an employee's account (pure rules; no I/O).
//
// Who may do what — always a STAFF login (src/lib/roles.ts); an external login
// linked to an employee record gets nothing:
//   - HR (hr:write): see and upload for every employee, remove any document;
//   - HR readers (hr:read): see every employee's documents;
//   - KRA managers (performance:manage, e.g. the Sales Head): see and upload
//     for the sales team the KRA scorecards cover (KRA_TEAM_ROLES) — not for
//     HR, Finance or anyone else;
//   - the employee's reporting manager: sees and uploads for that employee;
//   - the employee: sees their own and adds supporting documents.
//   Anyone may remove a document they uploaded themselves.
// ============================================================

export const KRA_DOC_MAX_BYTES = 5_000_000;
/** Logins whose KRA a KRA manager (performance:manage) looks after — same set as the KRA scorecards (kra.actions.ts). */
export const KRA_TEAM_ROLES = ["SALES_EXEC", "BD_EXECUTIVE"];
export const KRA_DOC_TITLE_MAX = 120;
export const KRA_DOC_NOTE_MAX = 500;

export interface KraDocAccessInput {
  isStaff: boolean;
  hrRead: boolean;
  hrWrite: boolean;
  perfManage: boolean;
  isSelf: boolean;
  isReportingManager: boolean;
  /** The employee's login is in KRA_TEAM_ROLES. */
  isKraTeam: boolean;
}
export interface KraDocAccess {
  read: boolean;
  upload: boolean;
  /** Remove anyone's document. */
  manage: boolean;
}

export function decideKraDocAccess(a: KraDocAccessInput): KraDocAccess {
  if (!a.isStaff) return { read: false, upload: false, manage: false };
  const manage = a.hrWrite;
  const kraManager = a.perfManage && a.isKraTeam;
  return {
    manage,
    read: manage || a.hrRead || kraManager || a.isSelf || a.isReportingManager,
    upload: manage || kraManager || a.isSelf || a.isReportingManager,
  };
}

export function canRemoveKraDoc(access: KraDocAccess, uploadedById: string, viewerId: string): boolean {
  return access.manage || (access.read && uploadedById === viewerId);
}

// ---------------- Periods ----------------
// "FY2026" = financial year April 2026 to March 2027; "2026-12" = a month.

const FY_RE = /^FY(\d{4})$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function isValidKraPeriod(p: unknown): p is string {
  if (typeof p !== "string") return false;
  const m = FY_RE.exec(p) ?? MONTH_RE.exec(p);
  if (!m) return false;
  const y = Number(m[1]);
  return y >= 2000 && y <= 2100;
}

export function kraPeriodLabel(p: string): string {
  const fy = FY_RE.exec(p);
  if (fy) {
    const y = Number(fy[1]);
    return `FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  }
  const m = MONTH_RE.exec(p);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : p;
}

/** Year + month (1-12) in India time. */
function istYearMonth(now: Date): { y: number; m: number } {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  return { y: ist.getUTCFullYear(), m: ist.getUTCMonth() + 1 };
}

/** The financial year a date falls in ("FY2026" for 1 Apr 2026 – 31 Mar 2027). */
export function currentKraFy(now = new Date()): string {
  const { y, m } = istYearMonth(now);
  return `FY${m >= 4 ? y : y - 1}`;
}

/** Sort key: newest first works with a plain descending sort (FY sorts as its April). */
export function kraPeriodSortKey(p: string): string {
  const fy = FY_RE.exec(p);
  return fy ? `${fy[1]}-04-Z` : `${p}-M`;
}

/** Choices for the upload form: next, this and last financial year, then the last 12 months and next month. */
export function kraPeriodOptions(now = new Date()): { value: string; label: string }[] {
  const fy = Number(currentKraFy(now).slice(2));
  const out = [fy + 1, fy, fy - 1].map((y) => ({ value: `FY${y}`, label: kraPeriodLabel(`FY${y}`) }));
  const { y, m } = istYearMonth(now);
  for (let i = -1; i < 12; i++) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const v = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push({ value: v, label: kraPeriodLabel(v) });
  }
  return out;
}

// ---------------- Files ----------------
// The type is decided from the bytes, not from what the browser claims.

export type KraDocKind = "pdf" | "jpeg" | "png" | "webp" | "xlsx" | "docx" | "xls" | "doc";

const MIME: Record<KraDocKind, string> = {
  pdf: "application/pdf",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  doc: "application/msword",
};

/** Shown in the browser; everything else downloads. */
export const KRA_DOC_INLINE_MIME = new Set([MIME.pdf, MIME.jpeg, MIME.png, MIME.webp]);

export const KRA_DOC_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.docx,.doc";

export function checkKraDocFile(
  fileName: string,
  bytes: Uint8Array
): { ok: true; kind: KraDocKind; mimeType: string } | { ok: false; error: string } {
  if (bytes.length === 0) return { ok: false, error: "That file is empty." };
  if (bytes.length > KRA_DOC_MAX_BYTES)
    return {
      ok: false,
      error: `That file is ${(bytes.length / 1_000_000).toFixed(1)} MB. Keep it under ${KRA_DOC_MAX_BYTES / 1_000_000} MB.`,
    };
  const ext = (fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "").trim();
  const at = (sig: number[], off = 0) => sig.every((b, i) => bytes[off + i] === b);
  let kind: KraDocKind | null = null;
  if (at([0x25, 0x50, 0x44, 0x46])) kind = "pdf";
  else if (at([0xff, 0xd8, 0xff])) kind = "jpeg";
  else if (at([0x89, 0x50, 0x4e, 0x47])) kind = "png";
  else if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) kind = "webp";
  else if (at([0x50, 0x4b, 0x03, 0x04])) kind = ext === "xlsx" ? "xlsx" : ext === "docx" ? "docx" : null;
  // Old .xls/.doc, and also a password-protected .xlsx/.docx (Office saves those in the same container).
  else if (at([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
    kind = ext === "xls" ? "xls" : ext === "doc" ? "doc" : ext === "xlsx" ? "xlsx" : ext === "docx" ? "docx" : null;
  if (!kind) return { ok: false, error: "Upload a PDF, a photo (JPG, PNG, WEBP), an Excel sheet or a Word document." };
  return { ok: true, kind, mimeType: MIME[kind] };
}

/** A file name safe to store and to put in a download header. */
export function cleanKraFileName(name: unknown): string {
  const base = typeof name === "string" ? name.split(/[\\/]/).pop() ?? "" : "";
  const cleaned = base.replace(/[^\w.\- ()]/g, "_").replace(/\s+/g, " ").trim();
  // Shorten the name but keep the extension: the file type check reads it.
  const ext = cleaned.match(/\.[A-Za-z0-9]{1,8}$/)?.[0] ?? "";
  const short = cleaned.length > 150 ? cleaned.slice(0, 150 - ext.length).trimEnd() + ext : cleaned;
  return short || "document";
}
