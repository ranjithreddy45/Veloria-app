// ============================================================
// Booking calendar: its colours and small shared class strings.
// ------------------------------------------------------------
// The design's four colours: green = confirmed, amber = a won deal that still
// needs a slot, purple = an open enquiry, grey with hatching = blocked (a
// blackout date or a booking on hold). A deal won at an outside venue keeps a
// slate tone of its own, as it had before.
//
// Every string is a full literal so Tailwind can read it, and every light
// colour has its dark partner. Sizes are written as text-[12px], never the
// app's named sizes, so they survive cn() beside a text colour.
//
// Two containers size things: `page` (the whole calendar) and `cal` (the
// main card). The card shows chips from 600px wide and dots below that, so
// it is right on a phone and beside the right rail alike.
// ============================================================

import type { EventKind, EventVariant } from "./calendar-types";

export interface Tone {
  /** A chip on the grid: pale tint, darker 3px left edge, darker words. */
  chip: string;
  /** A dot on the phone grid, the legend, and the bar beside a schedule entry. */
  dot: string;
  /** A status pill. */
  pill: string;
}

const GREEN: Tone = {
  chip: "border-[#2e9e76] bg-[#e3f4ec] text-[#17684b] dark:border-emerald-400 dark:bg-emerald-400/15 dark:text-emerald-200",
  dot: "bg-[#2e9e76] dark:bg-emerald-400",
  pill: "bg-[#e3f4ec] text-[#17684b] dark:bg-emerald-400/15 dark:text-emerald-200",
};
const AMBER: Tone = {
  chip: "border-[#e1a22a] bg-[#fdf0d2] text-[#855506] dark:border-amber-400 dark:bg-amber-400/15 dark:text-amber-200",
  dot: "bg-[#e1a22a] dark:bg-amber-400",
  pill: "bg-[#fdf0d2] text-[#855506] dark:bg-amber-400/15 dark:text-amber-200",
};
const PURPLE: Tone = {
  chip: "border-[#8a6fe0] bg-[#eeeafc] text-[#5a41b3] dark:border-violet-400 dark:bg-violet-400/15 dark:text-violet-200",
  dot: "bg-[#8a6fe0] dark:bg-violet-400",
  pill: "bg-[#eeeafc] text-[#5a41b3] dark:bg-violet-400/15 dark:text-violet-200",
};
const GREY: Tone = {
  chip: "border-[#a9a2ab] bg-[image:repeating-linear-gradient(135deg,#f2f0f1_0,#f2f0f1_5px,#e6e2e5_5px,#e6e2e5_10px)] text-[#655f69] dark:border-zinc-500 dark:bg-[image:repeating-linear-gradient(135deg,#322b31_0,#322b31_5px,#3d353c_5px,#3d353c_10px)] dark:text-zinc-300",
  dot: "bg-[#a9a2ab] dark:bg-zinc-500",
  pill: "bg-[#eeebed] text-[#655f69] dark:bg-zinc-500/25 dark:text-zinc-300",
};
const SLATE: Tone = {
  chip: "border-slate-400 bg-slate-100 text-slate-700 dark:border-slate-400 dark:bg-slate-400/15 dark:text-slate-200",
  dot: "bg-slate-400 dark:bg-slate-400",
  pill: "bg-slate-100 text-slate-700 dark:bg-slate-400/15 dark:text-slate-200",
};

export const TONE: Record<EventVariant, Tone> = {
  booking: GREEN,
  wonOutside: SLATE,
  wonNoSlot: AMBER,
  enquiry: PURPLE,
  blackout: GREY,
  hold: GREY,
};

/** The dot of each of the four kinds, for the legend and the Filters list. */
export const KIND_DOT: Record<EventKind, string> = {
  confirmed: GREEN.dot,
  needsSlot: AMBER.dot,
  enquiry: PURPLE.dot,
  blocked: GREY.dot,
};

/** The focus ring every control on the calendar shows for the keyboard. */
export const FOCUS = "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

/**
 * A small square button in the card's header (previous, next): 40px on a
 * phone so a thumb can hit it, 34px once the card is wide.
 */
export const HEAD_ICON_BUTTON = `inline-grid size-10 shrink-0 place-items-center rounded-[9px] border border-border bg-card text-foreground shadow-[0_1px_2px_#34202808] transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary disabled:pointer-events-none disabled:opacity-50 @min-[600px]/cal:size-[34px] ${FOCUS}`;

/** A small bordered text button in the card's header ("Today"). */
export const HEAD_BUTTON = `inline-flex h-10 shrink-0 items-center justify-center rounded-[9px] border border-border bg-card px-3.5 text-[13px] font-semibold text-foreground shadow-[0_1px_2px_#34202808] transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary disabled:pointer-events-none disabled:opacity-50 @min-[600px]/cal:h-[34px] ${FOCUS}`;

/** The small grey count beside a card title ("Day schedule 2"). */
export const COUNT_CHIP =
  "inline-flex min-w-6 items-center justify-center rounded-[6px] bg-muted px-1.5 py-0.5 text-[12px] font-semibold leading-[1.35] tabular-nums text-muted-foreground";

/** A card title in the right rail ("Day schedule", "Needs attention"). */
export const RAIL_TITLE = "text-[17px] font-bold leading-snug tracking-[-0.015em] text-foreground";
