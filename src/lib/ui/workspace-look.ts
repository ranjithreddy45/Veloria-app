// ============================================================
// The team app's page look, in one place.
// ------------------------------------------------------------
// Taken from the two pages the owner designed, /leads and /dashboard
// (31 Dec 2026). Every other internal page is built from the same pieces, so
// the app reads as one product:
//
//   heading row   one line: a large title, then the page's buttons on the
//                 right. No module chip, no caps line above it.
//   buttons       40px tall, 10px corners: white with a border, or the plum
//                 gradient for the page's one main action.
//   cards         white (bg-card), a 1px border, a very soft shadow.
//   list card     ONE card holds the tabs, the search and filters, the rows
//                 and the page controls. Nothing floats above the list.
//   tabs          plain words with a plum underline, count beside the word.
//   tables        12px sentence-case headings on a faint band; rows divided
//                 by one line; no caps.
//   labels        sentence case everywhere. Colour stays: status pills, icon
//                 chips and charts keep their hues.
//
// Every string is a full literal so Tailwind can read it. Colours are theme
// tokens (bg-card, border-border, text-foreground, text-primary), so dark mode
// follows. Do not pass a text size here through cn() together with a text
// colour: tailwind-merge drops one of them. Join with a space or a template.
// ============================================================

/** The warm gold of the full stop after a page title, and of small accents. */
export const LOOK_GOLD = "text-[#c4934a]";

// ---- Heading row ------------------------------------------------------------

/** The row: title block on the left, buttons on the right; wraps on a phone. */
export const LOOK_HEADING_ROW = "flex min-w-0 flex-wrap items-end justify-between gap-x-4 gap-y-3";
/** The page title. The same face and weight as "Leads." */
export const LOOK_TITLE =
  "min-w-0 break-words text-[29px] font-[560] leading-[1.05] tracking-[-0.048em] text-foreground sm:text-[35px]";
/** One quiet line above the title: a date, a place, where you are. Sentence case. */
export const LOOK_EYEBROW = "text-[13px] font-medium leading-snug text-muted-foreground";
/** One or two quiet lines under the title. */
export const LOOK_DESCRIPTION = "max-w-2xl text-[13.5px] leading-relaxed text-muted-foreground";

// ---- Buttons ------------------------------------------------------------------

const BUTTON_BASE =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border px-[15px] text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50";
/** A white button with a border: every action that is not the main one. */
export const LOOK_BUTTON = `${BUTTON_BASE} border-border bg-card text-foreground shadow-[0_1px_2px_rgba(52,32,40,0.04)] hover:border-primary hover:bg-accent hover:text-primary`;
/** The page's one main action, in the plum gradient. */
export const LOOK_BUTTON_MAIN = `${BUTTON_BASE} border-transparent bg-[linear-gradient(115deg,#9b2855,#71133c)] font-bold text-white shadow-[0_2px_4px_rgba(105,20,48,0.12)] hover:bg-[linear-gradient(115deg,#a32d5f,#801644)]`;
/** A square button that holds only an icon (give it an aria-label). */
export const LOOK_BUTTON_ICON =
  "inline-grid size-10 shrink-0 place-items-center rounded-[10px] text-muted-foreground transition-colors hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

// ---- Cards --------------------------------------------------------------------

/** A plain card. */
export const LOOK_CARD = "rounded-[17px] border border-border bg-card shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304]";
/** A card's own heading row: title on the left, a link or control on the right. */
export const LOOK_CARD_HEAD = "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 pt-[18px] pb-3";
/** A card's title. */
export const LOOK_CARD_TITLE = "text-[15.5px] font-bold leading-snug tracking-[-0.01em] text-foreground";
/** A small label inside a card (a field name, a group name). Sentence case. */
export const LOOK_LABEL = "text-[12px] font-semibold text-muted-foreground";

// ---- The list card ---------------------------------------------------------------

/**
 * The list card. On a phone the list sits flush on the page, as on /leads;
 * from a tablet up it is one white card.
 */
export const LOOK_LIST_CARD =
  "min-w-0 md:rounded-[17px] md:border md:border-border md:bg-card md:shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304]";
/** The tab row at the top of the list card. */
export const LOOK_TAB_ROW =
  "flex min-w-0 items-center gap-[17px] overflow-x-auto overscroll-x-contain border-b border-border [scrollbar-width:none] md:gap-6 md:px-[19px] [&::-webkit-scrollbar]:hidden";
export const LOOK_TAB =
  "relative inline-flex h-12 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md text-[13px] outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 md:h-[54px] md:gap-[7px]";
export const LOOK_TAB_ON =
  "font-bold text-primary after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:rounded-t-md after:bg-current";
export const LOOK_TAB_OFF = "font-medium text-muted-foreground";
/** The small count beside a tab's word. */
export const LOOK_COUNT =
  "min-w-5 rounded-[6px] px-[5px] py-0.5 text-center text-[11px] font-semibold leading-[1.35] tabular-nums";
export const LOOK_COUNT_ON = "bg-primary/10 text-primary";
export const LOOK_COUNT_OFF = "bg-card text-muted-foreground md:bg-muted/60";

/** The row of search and filters inside the list card. */
export const LOOK_TOOLBAR = "flex flex-wrap items-center gap-2 py-3 md:px-[18px] md:py-[14px]";
/** A search box in the toolbar (put the icon at left-3, 17px). Text stays 16px on a phone so the page does not zoom. */
export const LOOK_SEARCH =
  "h-10 w-full rounded-[10px] border border-border bg-card pl-9 pr-3 text-ellipsis shadow-none outline-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-ring/40 md:h-[38px] md:bg-muted/45 md:pl-[39px] md:text-[13px]";
/** A filter or tool button in the toolbar. */
export const LOOK_TOOL =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-border bg-card px-3 text-[12.7px] font-semibold text-foreground shadow-[0_1px_2px_#34202808] outline-none transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-[38px]";
/** The same button while its choice is narrowing the list. */
export const LOOK_TOOL_ON = "border-primary bg-primary/5 text-primary";

// ---- Tables ---------------------------------------------------------------------

/** The heading row of a table: a faint band, 12px sentence-case words. */
export const LOOK_THEAD_ROW =
  "h-[39px] border-b border-border bg-muted/30 text-left text-[12px] text-muted-foreground [&>th]:font-semibold";
/** A body row. */
export const LOOK_ROW = "border-b border-border last:border-0 hover:bg-muted/40";
/** The strip under the rows: "1–25 of 140", rows per page, previous / next. */
export const LOOK_PAGER =
  "flex flex-wrap items-center gap-2 py-3 text-[12px] text-muted-foreground md:gap-3.5 md:border-t md:border-border md:px-5 md:py-3.5";
