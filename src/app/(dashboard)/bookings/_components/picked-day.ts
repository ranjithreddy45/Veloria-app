// ============================================================
// Date-picker days <-> stored booking days.
// Bookings and blackouts are stored as a calendar day (@db.Date, UTC midnight)
// and every server check buckets by the UTC day. The date picker hands back the
// browser's LOCAL midnight, which in India (UTC+5:30) is the previous UTC day,
// so saving it as-is stored the day before the one the user picked.
// ============================================================

/** The day the user picked in the browser, as UTC midnight of that same day. */
export function pickedDayToUtc(date: Date): Date {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}

/** A stored day (UTC midnight) as local midnight of the same day, for the picker and labels. */
export function utcDayToLocal(date: Date | string): Date {
  const d = new Date(date);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}
