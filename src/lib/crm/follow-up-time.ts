// ============================================================
// Follow-up times, always in India time.
// ------------------------------------------------------------
// Lead.followUpDate is one instant. Three things were wrong with it
// (owner report, 16 Dec 2026 — "Nikitha Ravi was to be called at 5 PM"):
//   1. The picker on the lead page chose a DATE only, so "call at 5 PM" could
//      not be saved at all.
//   2. The automatic "next working day, 9 am" default was computed on the
//      server's clock, which runs in UTC — so it landed at 2:30 PM India time,
//      and Saturday/Sunday were judged by the UTC calendar.
//   3. Nothing told the rep when the time came (see follow-up-missed.ts).
//
// Existing follow-ups are never rewritten. A follow-up saved by the old
// date-only picker sits at midnight India time; it is shown as a date and is
// treated as due by the end of that working day (6 PM), never at midnight.
//
// Pure, no database: safe in client components and in tests.
// ============================================================

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The hour (India time) a date-only follow-up is treated as due. */
export const DATE_ONLY_DUE_HOUR_IST = 18;
/** The hour (India time) automatic follow-ups are set for. */
export const AUTO_FOLLOW_UP_HOUR_IST = 9;

/** The instant for an India-time wall clock: istAt("2026-12-15", 17, 0) = 5 PM IST. */
export function istAt(dateKey: string, hour: number, minute = 0): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, hour, minute) - IST_OFFSET_MS);
}

/** India's calendar date (yyyy-mm-dd) for an instant, plus `offsetDays`. */
export function istDateKeyOf(instant: Date, offsetDays = 0): string {
  return new Date(instant.getTime() + IST_OFFSET_MS + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** India-time hour and minute of an instant. */
export function istClock(instant: Date): { hour: number; minute: number } {
  const s = new Date(instant.getTime() + IST_OFFSET_MS);
  return { hour: s.getUTCHours(), minute: s.getUTCMinutes() };
}

/** 0 = Sunday … 6 = Saturday, on India's calendar. */
function istDay(instant: Date): number {
  return new Date(instant.getTime() + IST_OFFSET_MS).getUTCDay();
}

/** The next working day (Mon–Fri, India calendar) at 9 am India time. */
export function nextBusinessDayIst(from: Date = new Date()): Date {
  let offset = 1;
  for (;;) {
    const probe = istAt(istDateKeyOf(from, offset), AUTO_FOLLOW_UP_HOUR_IST);
    const day = istDay(probe);
    if (day !== 0 && day !== 6) return probe;
    offset++;
  }
}

/** True for a follow-up saved without a time (midnight India time, the old picker). */
export function isDateOnlyFollowUp(instant: Date): boolean {
  const { hour, minute } = istClock(instant);
  return hour === 0 && minute === 0 && instant.getUTCSeconds() === 0 && instant.getUTCMilliseconds() === 0;
}

/**
 * Automatic follow-ups saved before this change sit at exactly 09:00:00.000
 * UTC (2:30 PM IST), a time nobody chose. Those dated before LEGACY_AUTO_UNTIL
 * are treated like date-only ones (due by 6 PM, shown without a time). After
 * that date no old automatic value can exist, so a rep's own "2:30 PM" is
 * taken at face value.
 */
export const LEGACY_AUTO_UNTIL = new Date("2026-12-21T18:30:00.000Z"); // 22 Dec 00:00 IST

export function isLegacyAutoFollowUp(instant: Date): boolean {
  return (
    instant.getTime() < LEGACY_AUTO_UNTIL.getTime() &&
    instant.getUTCHours() === 9 &&
    instant.getUTCMinutes() === 0 &&
    instant.getUTCSeconds() === 0 &&
    instant.getUTCMilliseconds() === 0
  );
}

/** No time was really chosen: date-only picker, or the old automatic default. */
export function isUntimedFollowUp(instant: Date): boolean {
  return isDateOnlyFollowUp(instant) || isLegacyAutoFollowUp(instant);
}

/** When a follow-up actually falls due: its own time, or 6 PM when no time was chosen. */
export function effectiveDue(instant: Date): Date {
  return isUntimedFollowUp(instant)
    ? istAt(istDateKeyOf(instant), DATE_ONLY_DUE_HOUR_IST)
    : instant;
}

const DATE_FMT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const TIME_FMT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** "4:30 PM" (India time). */
export function formatIstTime(instant: Date): string {
  return TIME_FMT.format(instant).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toUpperCase()}`);
}

/** "14 Dec 2026" (India time). */
export function formatIstDate(instant: Date): string {
  return DATE_FMT.format(instant);
}

/** "15 Dec 2026, 5:00 PM" — or just "15 Dec 2026" for a date-only follow-up. */
export function formatFollowUp(value: Date | string | null | undefined): string {
  if (!value) return "Not set";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "Not set";
  return isUntimedFollowUp(d) ? formatIstDate(d) : `${formatIstDate(d)}, ${formatIstTime(d)}`;
}

/** Times offered in the picker: every 30 minutes, 8:00 AM to 9:30 PM (India time). */
export const FOLLOW_UP_TIME_SLOTS: { value: string; label: string }[] = (() => {
  const out: { value: string; label: string }[] = [];
  for (let h = 8; h <= 21; h++) {
    for (const m of [0, 30]) {
      const value = `${String(h).padStart(2, "0")}:${m === 0 ? "00" : "30"}`;
      const h12 = h % 12 === 0 ? 12 : h % 12;
      out.push({ value, label: `${h12}:${m === 0 ? "00" : "30"} ${h < 12 ? "AM" : "PM"}` });
    }
  }
  return out;
})();

/** The default time offered when none is chosen yet. */
export const DEFAULT_FOLLOW_UP_TIME = "11:00";

/** Quick choices: date keys relative to today (India calendar). */
export function quickFollowUpDays(now: Date = new Date()): { label: string; dateKey: string }[] {
  return [
    { label: "Today", dateKey: istDateKeyOf(now, 0) },
    { label: "Tomorrow", dateKey: istDateKeyOf(now, 1) },
    { label: "In 2 days", dateKey: istDateKeyOf(now, 2) },
    { label: "In a week", dateKey: istDateKeyOf(now, 7) },
  ];
}

/** "17:00" → { hour: 17, minute: 0 }, or null. */
export function parseSlot(value: string): { hour: number; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}
