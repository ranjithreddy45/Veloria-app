/**
 * Parse a rupee amount typed by hand. People type values the Indian way —
 * "15,00,000", "₹ 15,00,000", "Rs 1500000", "15 lakh", "1.5 cr" — and a bare
 * Number() turns every one of those into NaN.
 *
 * Returns undefined for an empty input, NaN when the text can't be read as a
 * non-negative amount (so callers can show a clear message), otherwise the
 * value in rupees.
 */
export function parseRupeeAmount(raw: string | null | undefined): number | undefined {
  const text = (raw ?? "").trim().toLowerCase();
  if (!text) return undefined;

  // Drop currency markers, commas and spaces.
  let s = text.replace(/₹|\brs\.?|\binr\b/g, "").replace(/[,\s]/g, "");

  let multiplier = 1;
  const unit = s.match(/(crores?|cr|lakhs?|lacs?|lac|l)$/);
  if (unit) {
    multiplier = unit[1].startsWith("c") ? 10_000_000 : 100_000;
    s = s.slice(0, -unit[1].length);
  }

  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) return NaN;
  const n = Number(s) * multiplier;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}
