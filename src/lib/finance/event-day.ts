// Event days as "YYYY-MM-DD" (India time), shared by server and client.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "YYYY-MM-DD" in India time: a @db.Date (UTC midnight) and an IST-midnight timestamp both land on the right day. */
export function eventDayKey(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** "2027-01-07" → "07 Jan 2027" (same style as the issue and due dates). No time-zone maths. */
export function formatEventDay(key: string | null | undefined): string | null {
  const m = key ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(key) : null;
  if (!m) return null;
  return `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}
