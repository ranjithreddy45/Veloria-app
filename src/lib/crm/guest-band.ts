// ============================================================
// Guest-count answers kept as the customer gave them.
// ------------------------------------------------------------
// Ad lead forms ask for guests as a band ("Under 50", "50-100", "500+",
// "800–1,200"). Lead.guestCount is one number, and the old parser kept only
// the first number it saw, so "Under 50" and "50-100" were both saved as 50
// and "500+" could not be told from 500. That was the biggest gap in lead
// reporting (developer brief, 16 Dec 2026).
//
// Now a lead keeps the band as answered (guestBand) plus its bounds
// (guestMin / guestMax, null = open-ended), and guestCount stays populated so
// existing reports and the "at least 50 guests" rule keep working:
//   - a range or "N+" stores its lower bound;
//   - "Under N" stores N - 1 — NOT N, which would wrongly pass the
//     at-least-50 rule and merge it with "50-100" again.
//
// Pure — no database, no network.
// ============================================================

export interface GuestBand {
  /** The answer as given, trimmed ("800–1,200"). */
  band: string;
  /** Lowest guest count the answer allows; null for "Under N". */
  min: number | null;
  /** Highest guest count the answer allows; null for "N+". */
  max: number | null;
  /** The single number stored in Lead.guestCount. */
  count: number;
}

const UNDER = /\b(under|below|less\s+than|fewer\s+than|lesser\s+than|within)\b|^\s*</i;
const UP_TO = /\b(up\s*to|upto|max(imum)?)\b/i;
const OVER = /\+|\b(above|over|more\s+than|plus|or\s+more|and\s+more|and\s+above|onwards|\d+\s*&\s*above)\b|^\s*>/i;

function sane(n: number): boolean {
  return Number.isFinite(n) && n > 0 && n < 100000;
}

/**
 * Read a guest-count answer: "150", "150 guests", "100-200", "800–1,200",
 * "500+", "1,200+", "Under 50", "less_than_50", "up to 100", "approx 250".
 * Returns null when it holds no usable number.
 */
export function parseGuestBand(raw: string | null | undefined): GuestBand | null {
  const band = (raw ?? "").trim().replace(/\s{2,}/g, " ");
  if (!band) return null;
  // Thousands separators ("1,200", "1,00,000") must not split a number in two.
  const text = band.replace(/_+/g, " ").replace(/(\d),(?=\d)/g, "$1");
  const nums = (text.match(/\d+/g) ?? []).map(Number).filter(sane);
  if (!nums.length) return null;

  if (nums.length >= 2) {
    const [a, b] = nums[0] <= nums[1] ? [nums[0], nums[1]] : [nums[1], nums[0]];
    return { band, min: a, max: b, count: a };
  }

  const n = nums[0];
  if (UNDER.test(text)) {
    const max = n > 1 ? n - 1 : n;
    return { band, min: null, max, count: max };
  }
  if (UP_TO.test(text)) return { band, min: null, max: n, count: n };
  if (OVER.test(text)) return { band, min: n, max: null, count: n };
  return { band, min: n, max: n, count: n };
}

/** "800–1,200 guests" when the band is known, else "250 guests", else null. */
export function guestLabel(l: { guestBand?: string | null; guestCount?: number | null }): string | null {
  const band = l.guestBand?.replace(/_+/g, " ").trim();
  if (band) return /guest|pax|people|persons/i.test(band) ? band : `${band} guests`;
  return l.guestCount ? `${l.guestCount} guests` : null;
}
