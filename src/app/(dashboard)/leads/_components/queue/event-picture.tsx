import { formatIstDate } from "@/lib/crm/follow-up-time";
import { cn } from "@/lib/utils";

// ============================================================
// The small picture beside a lead's event. It shows the KIND of event, never
// the hall, so it is hidden from screen readers and says nothing on its own.
// ============================================================

/** Event types are free text, so the first matching word group wins: "Wedding Reception" is a reception. */
const KINDS: [RegExp, number][] = [
  [/corporate|\bcorp\b|conference|seminar|meeting|\bteam\b|office|business|company|\blaunch|workshop|off-?site/, 5],
  [/recep/, 2],
  [/baby|naming|namakaran|cradle|house\s*-?warming|gr[ai]ha?\s*-?pravesh|pooja|puja/, 4],
  [/birth|b'?day/, 3],
  [/anniv|annriv/, 0],
  [/engage|\bring\b|haldi|meh[ae]n?di|sangeet/, 1],
  [/wedding|marriage|muhu?rth?am|nikah/, 0],
  [/party|cocktail|get[\s-]*to[\s-]*gether/, 3],
  [/^other$/, 5],
];

export function eventPictureIndex(eventType: string | null | undefined): number {
  const t = (eventType ?? "").trim().toLowerCase();
  return KINDS.find(([re]) => re.test(t))?.[1] ?? 0;
}

export function EventPicture({ eventType, className }: { eventType: string | null | undefined; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/leads/event-${eventPictureIndex(eventType)}.webp`}
      alt=""
      aria-hidden
      width={39}
      height={39}
      loading="lazy"
      decoding="async"
      className={cn("size-[39px] shrink-0 rounded-[9px] object-cover ring-1 ring-inset ring-black/5", className)}
    />
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "25 Feb", with the year only when the day alone could be misread. The window
 * without a year is one month back to eleven months ahead: under a year in
 * all, so the same "25 Feb" can never mean two dates.
 */
export function shortDay(date: Date, now: Date): string {
  const full = formatIstDate(date);
  const days = (date.getTime() - now.getTime()) / DAY_MS;
  return days > -31 && days < 334 ? full.replace(/,?\s*\d{4}$/, "") : full;
}
