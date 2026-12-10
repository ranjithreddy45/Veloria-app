// ============================================================
// Monthly Transactions — pure helpers (no I/O, client- and server-safe).
//
//   Month keys        "2026-12"  (the India calendar month)
//   istMonthRange()   both kinds of window a month needs:
//                       dateStart/dateEnd   for @db.Date-like columns that hold
//                                           UTC midnight of the India day
//                                           (Payout.paidOn, FinBankTxn.date,
//                                           VendorBill.eventDate, Booking.date)
//                       instantStart/End    for real instants (Payment.paidAt,
//                                           Payout.paidAt, createdAt)
//   runningBillStatus()  a bill's paid / outstanding / status AFTER each of its
//                        payments, in the order they were paid
//   buildCsv()        RFC-4180 CSV with a UTF-8 BOM for Excel, formula-safe
//   checkStatementFile()  server-side type + size check of an uploaded file
//
// IST is a fixed +05:30 (no DST), so plain millisecond maths is exact.
// ============================================================

import { vendorPaymentSummary, type VendorPaymentStatus } from "@/lib/finance/vendor-payment-status";

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

const round2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------
// Month keys
// ------------------------------------------------------------

export interface MonthParts {
  year: number;
  /** 1..12 */
  month: number;
}

/** "2026-12" → { year: 2026, month: 12 }; null for anything else (incl. years outside 2000–2100). */
export function parseMonthKey(value: unknown): MonthParts | null {
  if (typeof value !== "string") return null;
  const m = MONTH_KEY_RE.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  if (year < 2000 || year > 2100) return null;
  return { year, month: Number(m[2]) };
}

export function monthKeyOf(parts: MonthParts): string {
  return `${parts.year}-${String(parts.month).padStart(2, "0")}`;
}

/** The India calendar month that contains `now`. */
export function currentIstMonthKey(now: Date): string {
  const s = new Date(now.getTime() + IST_OFFSET_MS);
  return monthKeyOf({ year: s.getUTCFullYear(), month: s.getUTCMonth() + 1 });
}

/** Move a month key by `delta` months ("2026-12", +1 → "2027-01"). */
export function shiftMonthKey(key: string, delta: number): string {
  const p = parseMonthKey(key);
  if (!p) throw new Error(`Invalid month "${key}"`);
  const idx = p.year * 12 + (p.month - 1) + delta;
  return monthKeyOf({ year: Math.floor(idx / 12), month: (idx % 12) + 1 });
}

/** "2026-12" → "December 2026". */
export function monthLabel(key: string): string {
  const p = parseMonthKey(key);
  if (!p) return key;
  return `${MONTH_NAMES[p.month - 1]} ${p.year}`;
}

/** The month to show: a valid key from the URL that is not in the future, else the current IST month. */
export function resolveMonthKey(raw: unknown, now: Date): string {
  const current = currentIstMonthKey(now);
  const p = parseMonthKey(raw);
  if (!p) return current;
  const key = monthKeyOf(p);
  return key > current ? current : key;
}

// ------------------------------------------------------------
// Windows
// ------------------------------------------------------------

export interface IstMonthRange extends MonthParts {
  key: string;
  /** UTC midnight of the 1st (India day) — for date-only columns. Inclusive. */
  dateStart: Date;
  /** UTC midnight of the 1st of the next month. Exclusive. */
  dateEnd: Date;
  /** The real instant of 00:00 IST on the 1st. Inclusive. */
  instantStart: Date;
  /** The real instant of 00:00 IST on the 1st of the next month. Exclusive. */
  instantEnd: Date;
}

export function istMonthRange(key: string): IstMonthRange {
  const p = parseMonthKey(key);
  if (!p) throw new Error(`Invalid month "${key}"`);
  const startMs = Date.UTC(p.year, p.month - 1, 1);
  const endMs = Date.UTC(p.year, p.month, 1);
  return {
    ...p,
    key: monthKeyOf(p),
    dateStart: new Date(startMs),
    dateEnd: new Date(endMs),
    instantStart: new Date(startMs - IST_OFFSET_MS),
    instantEnd: new Date(endMs - IST_OFFSET_MS),
  };
}

/** India's calendar day of a real instant, as "yyyy-mm-dd". */
export function istDayKeyOfInstant(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The day a date-only value (UTC midnight of the India day) stands for, as "yyyy-mm-dd". */
export function dayKeyOfDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * The India day a payout was paid on: the recorded value date (paidOn,
 * date-only) wins; otherwise the IST day of the paidAt instant. Null when
 * neither is set.
 */
export function payoutPaidDayKey(p: { paidOn?: Date | null; paidAt?: Date | null }): string | null {
  if (p.paidOn) return dayKeyOfDateOnly(p.paidOn);
  if (p.paidAt) return istDayKeyOfInstant(p.paidAt);
  return null;
}

/** "2026-12-05" → "05 Dec 2026" (no time zone involved: the key IS the India day). */
export function formatDayKey(key: string | null | undefined): string {
  if (!key) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return key;
  return `${m[3]} ${MONTH_NAMES[Number(m[2]) - 1].slice(0, 3)} ${m[1]}`;
}

// ------------------------------------------------------------
// Money
// ------------------------------------------------------------

/** ₹ with Indian digit grouping; paise shown only when there are any. */
export function formatRupees(n: number): string {
  const v = round2(Number.isFinite(n) ? n : 0);
  const whole = Math.abs(v - Math.trunc(v)) < 0.005;
  const s = new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(Math.abs(v));
  return `${v < 0 ? "-" : ""}₹${s}`;
}

/** Parse an optional rupee figure typed by a person ("1,25,000.50"). Undefined when blank; null when not a number. */
export function parseRupeeInput(raw: string | number | null | undefined): number | undefined | null {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === "number") return Number.isFinite(raw) && Math.abs(raw) < 1e13 ? round2(raw) : null;
  const t = raw.replace(/[₹,\s]/g, "");
  if (t === "") return undefined;
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && Math.abs(n) < 1e13 ? round2(n) : null;
}

// ------------------------------------------------------------
// Running bill status
// ------------------------------------------------------------

export interface BillPaymentInput {
  id: string;
  amount: number;
  paidOn?: Date | null;
  paidAt?: Date | null;
  createdAt?: Date | null;
}

export interface BillStatusAfter {
  amount: number;
  paid: number;
  outstanding: number;
  status: VendorPaymentStatus;
}

/** Stable "paid order": value day, then the paid instant, then when it was recorded, then id. */
export function comparePayments(a: BillPaymentInput, b: BillPaymentInput): number {
  const dayA = payoutPaidDayKey(a) ?? "9999-12-31";
  const dayB = payoutPaidDayKey(b) ?? "9999-12-31";
  if (dayA !== dayB) return dayA < dayB ? -1 : 1;
  const tA = a.paidAt?.getTime() ?? a.createdAt?.getTime() ?? 0;
  const tB = b.paidAt?.getTime() ?? b.createdAt?.getTime() ?? 0;
  if (tA !== tB) return tA - tB;
  const cA = a.createdAt?.getTime() ?? 0;
  const cB = b.createdAt?.getTime() ?? 0;
  if (cA !== cB) return cA - cB;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * For each PAID payment on a bill, the bill's position right after it
 * (the single status rule in vendor-payment-status.ts). Advances netted into
 * the bill count as paid from the start.
 */
export function runningBillStatus(args: {
  billAmount: number;
  nettedAdvance?: number;
  cancelled?: boolean;
  payments: BillPaymentInput[];
}): Map<string, BillStatusAfter> {
  const out = new Map<string, BillStatusAfter>();
  const sorted = [...args.payments].sort(comparePayments);
  let cumulative = 0;
  for (const p of sorted) {
    cumulative = round2(cumulative + Math.max(0, Number(p.amount) || 0));
    out.set(
      p.id,
      vendorPaymentSummary({
        amount: args.billAmount,
        paidPayouts: cumulative,
        nettedAdvance: args.nettedAdvance ?? 0,
        cancelled: args.cancelled,
      }),
    );
  }
  return out;
}

/** "₹50,000 bill · ₹20,000 paid · ₹30,000 outstanding", "Fully paid", "Bill cancelled". */
export function billStatusLine(s: BillStatusAfter): string {
  if (s.status === "CANCELLED") return "Bill cancelled";
  if (s.status === "FULL") {
    const over = round2(s.paid - s.amount);
    return over > 0.004 ? `Fully paid (${formatRupees(over)} over the bill)` : "Fully paid";
  }
  return `${formatRupees(s.amount)} bill · ${formatRupees(s.paid)} paid · ${formatRupees(s.outstanding)} outstanding`;
}

/** Sum of PAID payments on or before a day key (inclusive). */
export function paidUpTo(payments: BillPaymentInput[], lastDayKey: string): number {
  let total = 0;
  for (const p of payments) {
    const day = payoutPaidDayKey(p);
    if (day && day <= lastDayKey) total += Math.max(0, Number(p.amount) || 0);
  }
  return round2(total);
}

/** The last India day of a month key ("2026-02" → "2026-02-28"). */
export function lastDayKeyOfMonth(key: string): string {
  const r = istMonthRange(key);
  return dayKeyOfDateOnly(new Date(r.dateEnd.getTime() - 24 * 60 * 60 * 1000));
}

// ------------------------------------------------------------
// Bank statements
// ------------------------------------------------------------

/** Largest statement file accepted (raw bytes). */
export const MAX_STATEMENT_BYTES = 10 * 1024 * 1024;

/**
 * What the browser can actually send. The file travels as base64 inside a
 * server-action body capped at 12 MB (next.config.ts), and base64 is 4/3 the
 * size, so the client stops a little under 9 MB. The server still enforces
 * MAX_STATEMENT_BYTES on the decoded bytes.
 */
export const CLIENT_MAX_STATEMENT_MB = 8.5;

export type StatementKind = "pdf" | "csv" | "xlsx" | "xls" | "image";

export const STATEMENT_ACCEPT =
  ".pdf,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp,application/pdf,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,image/png,image/jpeg,image/webp";

const CANONICAL_MIME: Record<StatementKind | "png" | "jpeg" | "webp", string> = {
  pdf: "application/pdf",
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  image: "image/jpeg",
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

function extOf(fileName: string): string {
  const i = fileName.lastIndexOf(".");
  return i >= 0 ? fileName.slice(i + 1).toLowerCase() : "";
}

function startsWith(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[offset + i] !== sig[i]) return false;
  return true;
}

/** Keep a file name printable and short; never empty. */
export function cleanFileName(name: unknown): string {
  const base = String(name ?? "")
    .replace(/[\\/]/g, "_")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(-150);
  return base || "statement";
}

/**
 * Decide what an uploaded statement really is from its bytes (not just the
 * name or the browser's type), and refuse anything else or anything too big.
 */
export function checkStatementFile(args: {
  fileName: string;
  mime: string;
  bytes: Uint8Array;
}): { ok: true; kind: StatementKind; contentType: string } | { ok: false; error: string } {
  const { bytes } = args;
  if (bytes.length === 0) return { ok: false, error: "The file is empty." };
  if (bytes.length > MAX_STATEMENT_BYTES) return { ok: false, error: "The file is larger than 10 MB. Please upload a smaller file." };

  const ext = extOf(args.fileName);
  const mime = (args.mime || "").toLowerCase();

  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return { ok: true, kind: "pdf", contentType: CANONICAL_MIME.pdf }; // %PDF
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return { ok: true, kind: "image", contentType: CANONICAL_MIME.png };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { ok: true, kind: "image", contentType: CANONICAL_MIME.jpeg };
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return { ok: true, kind: "image", contentType: CANONICAL_MIME.webp };
  }
  // XLSX is a zip; only accept a zip when it was presented as a spreadsheet.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (ext === "xlsx" || mime.includes("spreadsheetml")) return { ok: true, kind: "xlsx", contentType: CANONICAL_MIME.xlsx };
    return { ok: false, error: "Only PDF, CSV, Excel (XLSX/XLS) or image files can be uploaded." };
  }
  // Legacy .xls (OLE2 compound file).
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (ext === "xls" || mime === "application/vnd.ms-excel") return { ok: true, kind: "xls", contentType: CANONICAL_MIME.xls };
    return { ok: false, error: "Only PDF, CSV, Excel (XLSX/XLS) or image files can be uploaded." };
  }
  // CSV: named or typed as CSV, and plain text (no NUL bytes in the first 64 KB).
  const looksCsv = ext === "csv" || mime === "text/csv" || mime === "application/csv" || (mime === "application/vnd.ms-excel" && ext === "csv");
  if (looksCsv) {
    const probe = bytes.subarray(0, Math.min(bytes.length, 64 * 1024));
    if (probe.includes(0)) return { ok: false, error: "This CSV file doesn't look like plain text. Please export it again as CSV." };
    return { ok: true, kind: "csv", contentType: CANONICAL_MIME.csv };
  }
  return { ok: false, error: "Only PDF, CSV, Excel (XLSX/XLS) or image files can be uploaded." };
}

/** Decode CSV bytes to text: UTF-8, BOM stripped. */
export function csvBytesToText(bytes: Uint8Array): string {
  const text = new TextDecoder("utf-8").decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Human-readable size: "820 KB", "2.4 MB". */
export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Active bank accounts that have no (non-deleted) statement for the month yet. */
export function missingStatementAccounts<T extends { id: string }>(
  accounts: readonly T[],
  statements: readonly { bankAccountId: string | null }[],
): T[] {
  const covered = new Set(statements.map((s) => s.bankAccountId).filter((v): v is string => !!v));
  return accounts.filter((a) => !covered.has(a.id));
}

// ------------------------------------------------------------
// Totals
// ------------------------------------------------------------

export function monthTotals(args: {
  receipts: readonly { amount: number }[];
  refunds: readonly { amount: number }[];
  vendorPayments: readonly { amount: number }[];
}): { moneyIn: number; refundsOut: number; vendorOut: number; net: number } {
  const sum = (rows: readonly { amount: number }[]) => round2(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0));
  const moneyIn = sum(args.receipts);
  const refundsOut = sum(args.refunds);
  const vendorOut = sum(args.vendorPayments);
  return { moneyIn, refundsOut, vendorOut, net: round2(moneyIn - refundsOut - vendorOut) };
}

// ------------------------------------------------------------
// CSV
// ------------------------------------------------------------

export type CsvValue = string | number | null | undefined;

/**
 * One RFC-4180 cell. Text is always quoted (doubling inner quotes); text that
 * a spreadsheet would run as a formula (= + - @, tab, CR) gets a leading
 * apostrophe. Numbers go out bare with two decimals at most.
 */
export function csvCell(v: CsvValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(round2(v)) : "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Header + rows → CSV text with a UTF-8 BOM and CRLF line ends (opens cleanly in Excel). */
export function buildCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [header.map((h) => csvCell(h)).join(",")];
  for (const r of rows) lines.push(r.map((c) => csvCell(c)).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
