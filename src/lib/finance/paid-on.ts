// ============================================================
// "Date paid" on a manual payment entry. Pure: `now` is always injected, so it
// is safe on the server and in the browser.
//
// Owner, 21 Dec 2026: staff often enter cash, cheques and transfers a day or
// more after the customer paid. Collections ("paid on time?") reads
// Payment.paidAt, so the entry must carry the day the money really came in.
//
// Rules (India days, "YYYY-MM-DD"):
//   - nothing entered       -> now (the old behaviour)
//   - today                 -> now (keeps the real time of day)
//   - an earlier day        -> 12:00 noon India time on that day. Noon is
//                              06:30 UTC on the SAME date, so the UTC-based
//                              month / financial-year helpers (GL period) and
//                              the India-day helpers agree on the day.
//   - a future day          -> refused
//   - before the earliest day -> refused. The earliest day is the 1st of this
//     India month, or 3 days ago if that is earlier (the first days of a month
//     can still date last month's last days). This keeps closed monthly
//     figures (targets, the sales race, the 7 PM report) from moving, and
//     matches the race's own 3-day look-back, so a first payment is never
//     dated outside the window that awards its points.
// recordPayment also refuses a day before the invoice's issue date (the ledger
// would otherwise book the cash before the sale).
// ============================================================

import { IST_OFFSET_MS, istDateKey } from "@/lib/home/ist";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Early in a month, a payment can still be dated this many days back into last month. */
export const PAID_ON_GRACE_DAYS = 3;

export type PaidOnResult =
  | { ok: true; date: Date; backdated: boolean }
  | { ok: false; error: string };

const KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** UTC-midnight milliseconds for a valid "YYYY-MM-DD", else null. */
function keyToUtcMs(key: string): number | null {
  const m = KEY_RE.exec(key);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  // Rejects 2026-02-30, 2026-13-01 and the like (Date.UTC would roll them over).
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms;
}

/** Earliest and latest day the "Date paid" box accepts, as "YYYY-MM-DD". */
export function paidOnBounds(now: Date): { min: string; max: string } {
  const max = istDateKey(now);
  const monthStart = `${max.slice(0, 8)}01`;
  const graceStart = new Date(keyToUtcMs(max)! - PAID_ON_GRACE_DAYS * DAY_MS).toISOString().slice(0, 10);
  return { min: graceStart < monthStart ? graceStart : monthStart, max };
}

/** Turn the "Date paid" box into the instant stored in Payment.paidAt. */
export function parsePaidOn(value: string | null | undefined, now: Date): PaidOnResult {
  if (value != null && typeof value !== "string") {
    return { ok: false, error: "Enter the date paid as a full date (day, month and year)." };
  }
  const key = (value ?? "").trim();
  if (!key) return { ok: true, date: now, backdated: false };

  const dayMs = keyToUtcMs(key);
  if (dayMs === null) return { ok: false, error: "Enter the date paid as a full date (day, month and year)." };

  const today = istDateKey(now);
  if (key > today) return { ok: false, error: "Date paid can't be in the future." };
  if (key === today) return { ok: true, date: now, backdated: false };

  if (key < paidOnBounds(now).min) {
    return {
      ok: false,
      error: `Date paid can't be earlier than ${formatKey(paidOnBounds(now).min)}. For older payments, ask Finance.`,
    };
  }

  // 12:00 noon India time on that day.
  return { ok: true, date: new Date(dayMs + 12 * 60 * 60 * 1000 - IST_OFFSET_MS), backdated: true };
}

/** "2026-12-01" -> "1 Dec 2026". */
export function formatKey(key: string): string {
  const ms = keyToUtcMs(key);
  if (ms === null) return key;
  return new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
