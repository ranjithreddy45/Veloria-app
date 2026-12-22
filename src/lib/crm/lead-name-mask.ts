// ============================================================
// A lead with no real name is often named after the caller's phone number.
// Alerts (bell, browser push, email subject, WhatsApp) must not show that
// number in full: only its last 4 digits. Real names are unchanged.
// Pure (no database).
// ============================================================

const MASK = "••••";

function digitsOf(s: string): string {
  return s.replace(/\D/g, "");
}

/** Mostly digits, optional +, spaces, dashes, brackets; at least 7 digits. */
export function looksLikePhone(text: string | null | undefined): boolean {
  const t = (text ?? "").trim();
  return /^\+?[\d\s\-()]+$/.test(t) && digitsOf(t).length >= 7;
}

/**
 * "9876543210" → "Caller ••••3210". A phone number inside a longer name or
 * title ("Phone Lead — +91 98765 43210") keeps the words and masks the number.
 * Inside longer text only runs of 10+ digits count, so dates and guest counts stay.
 */
export function maskPhoneName(text: string): string;
export function maskPhoneName(text: string | null | undefined): string | null | undefined;
export function maskPhoneName(text: string | null | undefined): string | null | undefined {
  if (!text) return text;
  if (looksLikePhone(text)) return `Caller ${MASK}${digitsOf(text).slice(-4)}`;
  return text.replace(/\+?\d[\d\s\-()]{8,}\d/g, (run) => {
    const d = digitsOf(run);
    return d.length >= 10 ? `${MASK}${d.slice(-4)}` : run;
  });
}
