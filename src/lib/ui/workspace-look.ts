// ============================================================
// The team app's page look, in one place.
// ------------------------------------------------------------
// Taken from the owner's design file of 1 Jan 2027 (183 staff pages). Every
// internal page is built from the same pieces, so the app reads as one
// product:
//
//   heading row   a large serif title (Newsreader), one quiet line under it,
//                 the page's buttons on the right. No dot after the title, no
//                 module chip, no caps line above it.
//   buttons       40px tall, 10px corners: white with a border, or flat wine
//                 for the page's one main action.
//   metrics       a row of tiles (label, number, one quiet line), or ONE
//                 joined strip with hairlines between the cells. See
//                 StatTile and MetricStrip.
//   cards         white (bg-card), a 1px border, 15px corners, a very soft
//                 shadow.
//   list card     ONE card holds the tabs, the search and filters, the rows
//                 and the page controls. Nothing floats above the list.
//   tabs          pills: the open one has a pale rose ground and wine words;
//                 a small count sits beside the word.
//   switch        a grey track with a white piece (List | Board).
//   tables        small capitals on a faint band; rows divided by one line; a
//                 bold name with a soft second line in the first column; a
//                 chevron at the end of a row that opens something.
//   badges        pastel ground, a dot, 7px corners.
//   labels        sentence case everywhere except table headings.
//
// The colours, corner sizes and the flat ground of the content area are set
// in src/app/globals.css ("Interactive design"), on `.workspace-ground
// #main-content`. The strings below are for the pieces a page draws itself.
//
// Every string is a full literal so Tailwind can read it. Colours are theme
// tokens (bg-card, border-border, text-foreground, text-primary) wherever one
// exists, so dark mode follows. Do not pass a text size here through cn()
// together with a text colour: tailwind-merge drops one of them. Join with a
// space or a template.
// ============================================================

/** The look's soft card shadow, as a Tailwind class. */
const SHADOW = "shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04]";

/** Warm gold, for small accents. (The full stop after a page title is gone.) */
export const LOOK_GOLD = "text-[#c4934a]";

// ---- Heading row ------------------------------------------------------------

/** The row: title block on the left, buttons on the right; wraps on a phone. */
export const LOOK_HEADING_ROW = "flex min-w-0 flex-wrap items-center justify-between gap-x-[14px] gap-y-3";
/**
 * The page title: Newsreader, 30px on a phone, then 33 to 46px with the
 * window (37px on a 1440px laptop). An <h1> inside the content area gets the
 * face from globals.css.
 */
export const LOOK_TITLE =
  "min-w-0 break-words text-[30px] font-[540] leading-[1.1] tracking-[-0.04em] text-[#301e28] dark:text-foreground sm:text-[length:clamp(33px,2.6vw,46px)]";
/** One quiet line above the title: a date, a place, where you are. Sentence case. */
export const LOOK_EYEBROW = "text-[12.5px] font-medium leading-snug text-muted-foreground";
/** One or two quiet lines under the title. */
export const LOOK_DESCRIPTION = "max-w-[70ch] text-[13px] leading-[1.45] text-muted-foreground sm:text-[14px]";

// ---- Buttons ------------------------------------------------------------------

// pointer-coarse: 44px on a touch screen, the height the app-wide touch rule
// already gives every real <button>. Without it a LINK with this look stayed
// at 40px beside a 44px button in the same row.
const BUTTON_BASE =
  "inline-flex h-10 shrink-0 items-center justify-center gap-[9px] whitespace-nowrap rounded-[10px] border px-[15px] text-[13.5px] tracking-[-0.008em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-11";
/** A white button with a border: every action that is not the main one. */
export const LOOK_BUTTON = `${BUTTON_BASE} border-input bg-card font-[570] text-foreground ${SHADOW} hover:border-primary/35 hover:bg-accent hover:text-primary`;
/** The page's one main action: flat wine, white words. */
export const LOOK_BUTTON_MAIN = `${BUTTON_BASE} border-[#842749] bg-[#842749] font-[620] text-white shadow-[0_2px_2px_#510b2710,inset_0_1px_1px_#ffffff12] hover:border-[#5f1534] hover:bg-[#5f1534] dark:border-[#9a3459] dark:bg-[#9a3459] dark:hover:border-[#ab3f66] dark:hover:bg-[#ab3f66]`;
/** A square button that holds only an icon (give it an aria-label). */
export const LOOK_BUTTON_ICON =
  "inline-grid size-10 shrink-0 place-items-center rounded-[10px] text-muted-foreground transition-colors hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11";

// ---- Cards --------------------------------------------------------------------

/** A plain card. */
export const LOOK_CARD = `rounded-[13px] border border-border bg-card ${SHADOW} sm:rounded-[15px]`;
/** A card's own heading row: title on the left, a link or control on the right. */
export const LOOK_CARD_HEAD =
  "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-[15px] pt-[15px] pb-3 sm:px-[22px] sm:pt-[22px] sm:pb-[15px]";
/** The padding of a card's body under LOOK_CARD_HEAD (use LOOK_CARD_PAD for a card with no heading). */
export const LOOK_CARD_BODY = "px-[15px] pb-[15px] sm:px-[22px] sm:pb-[22px]";
/** The padding of a card with no heading row. */
export const LOOK_CARD_PAD = "p-[15px] sm:p-[22px]";
/** A card's title. */
export const LOOK_CARD_TITLE = "text-[16px] font-[675] leading-[1.3] tracking-[-0.03em] text-foreground sm:text-[17px]";
/** A small label inside a card (a field name, a group name). Sentence case. */
export const LOOK_LABEL = "text-[13px] font-[615] tracking-[0.003em] text-[#564a52] dark:text-[#cdbdc8]";
/**
 * A wine link at the right end of a card's heading row ("All events →"). The
 * ::before widens its tap area by 4px each way without moving anything (40px
 * tall on a touch screen, where a link is 32px at least).
 */
export const LOOK_LINK =
  "relative inline-flex items-center gap-1.5 text-[12.5px] font-[630] text-primary underline-offset-4 before:absolute before:-inset-1 hover:underline";

// ---- The list card ---------------------------------------------------------------

/**
 * The list card: one white card at every width (13px corners on a phone, 15px
 * from a tablet up). A wide table scrolls sideways inside it. A list that
 * turns its rows into separate cards on a phone (DataTable) sits flush on the
 * page there instead: see LOOK_LIST_CARD_FLUSH_PHONE.
 */
export const LOOK_LIST_CARD = `min-w-0 rounded-[13px] border border-border bg-card ${SHADOW} sm:rounded-[15px]`;
/** Add to LOOK_LIST_CARD when the rows are their own cards on a phone: no outer card below md. */
export const LOOK_LIST_CARD_FLUSH_PHONE =
  "max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none";
/** The tab row at the top of the list card: pills, scrolling sideways when they do not fit. */
export const LOOK_TAB_ROW =
  "flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain border-b border-[color:var(--look-rule,var(--border))] px-[10px] pt-[10px] pb-[9px] [scrollbar-width:none] sm:gap-2 sm:px-[22px] sm:pt-4 sm:pb-[13px] [&::-webkit-scrollbar]:hidden";
/**
 * One tab: a pill. 40px tall on a phone and on any touch screen, 35px with a
 * mouse from a tablet up. tap-exempt: the pill sets its own height, so a tab
 * that is a <button> and one that is a link come out the same (the app-wide
 * touch rule would make only the button 44px).
 */
export const LOOK_TAB =
  "tap-exempt relative inline-flex h-10 shrink-0 items-center gap-[7px] whitespace-nowrap rounded-[8px] px-2 text-[12px] outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 sm:h-[35px] sm:px-[11px] sm:text-[13px] pointer-coarse:min-h-10";
export const LOOK_TAB_ON = "bg-accent font-[570] text-primary";
export const LOOK_TAB_OFF = "font-[570] text-[#71636c] dark:text-muted-foreground";
/** The small count beside a tab's word. */
export const LOOK_COUNT =
  "min-w-[18px] rounded-[5px] px-[5px] py-0.5 text-center text-[11px] font-[480] leading-[1.35] tabular-nums";
export const LOOK_COUNT_ON = "bg-[#2212200b] text-primary dark:bg-white/10";
export const LOOK_COUNT_OFF = "bg-[#2212200b] text-[#71636c] dark:bg-white/10 dark:text-muted-foreground";

/** The row of search and filters inside the list card. */
export const LOOK_TOOLBAR = "flex flex-wrap items-center gap-2 p-3 sm:gap-[11px] sm:px-[22px] sm:py-4";
/** A search box in the toolbar (put the icon at left-3, 16px). Text stays 16px on a phone so the page does not zoom. */
export const LOOK_SEARCH =
  "h-10 w-full rounded-[9px] border border-input bg-card pl-9 pr-3 text-ellipsis shadow-none outline-none placeholder:text-muted-foreground focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-primary/10 md:h-[38px] md:pl-[36px] md:text-[13.3px]";
/** A filter or tool button in the toolbar. */
export const LOOK_TOOL =
  `inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[9px] border border-input bg-card px-3 text-[13px] font-[535] text-foreground ${SHADOW} outline-none transition-colors hover:border-primary/35 hover:bg-accent hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-[38px]`;
/** The same button while its choice is narrowing the list. */
export const LOOK_TOOL_ON = "border-primary bg-primary/5 text-primary";

/** The grey track of a segmented switch (List | Board, All | Paid | Due). */
export const LOOK_SWITCH =
  "inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[9px] bg-[#f4f1f1] p-[3px] align-middle [scrollbar-width:none] dark:bg-muted [&::-webkit-scrollbar]:hidden";
/**
 * One piece of the switch. Add LOOK_SWITCH_ON to the chosen one. 36px on a
 * phone and on any touch screen, 31px with a mouse from a tablet up. It sets
 * its own height (tap-exempt), so a piece that is a <button> and one that is
 * a link match; the ::before gives it a tap area 3px taller each way (42px),
 * which is exactly the track's padding, so nothing hangs out of the track.
 */
export const LOOK_SWITCH_ITEM =
  "tap-exempt relative before:absolute before:inset-x-0 before:-inset-y-[3px] inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] px-[11px] text-[12px] font-[570] text-[#6a6169] outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:text-muted-foreground sm:h-[31px] sm:px-[13px] sm:text-[12.7px] pointer-coarse:min-h-9";
// dark:text-primary is needed: LOOK_SWITCH_ITEM sets dark:text-muted-foreground,
// which would otherwise keep the chosen word grey in dark mode.
export const LOOK_SWITCH_ON = "bg-card font-[655] text-primary shadow-[0_1px_4px_#54203d1a] dark:bg-primary/15 dark:text-primary";

// ---- Tables ---------------------------------------------------------------------

/** The heading row of a table: a faint band, small capitals. */
export const LOOK_THEAD_ROW =
  "h-[41px] border-y border-[color:var(--look-rule,var(--border))] bg-[color:var(--look-band,transparent)] text-left text-[11.25px] uppercase tracking-[0.038em] text-[#756972] dark:text-muted-foreground [&>th]:font-[650]";
/** A body row. */
export const LOOK_ROW =
  "border-b border-[color:var(--look-rule,var(--border))] last:border-0 hover:bg-[color:var(--look-hover,transparent)]";
/**
 * The first cell of a row: a bold name over a soft second line. Use
 * <RowTitle> from src/components/ui/table.tsx, or these two strings.
 */
export const LOOK_ROW_NAME = "block text-[13.7px] font-[620] leading-[1.4] tracking-[-0.012em] text-[#342831] dark:text-foreground";
export const LOOK_ROW_SUB = "mt-[3px] block text-[12px] font-[460] leading-[1.4] text-muted-foreground";
/** The strip under the rows: "1–25 of 140", rows per page, previous / next. */
export const LOOK_PAGER =
  "flex flex-wrap items-center gap-2 border-t border-[color:var(--look-rule,var(--border))] px-3 py-3 text-[12px] text-muted-foreground sm:gap-3.5 sm:px-[22px] sm:py-3.5";

// ---- Badges and initials ------------------------------------------------------------

/** The seven pastel families of the design: ground, ink and dot. */
export const LOOK_TONES = {
  teal: "bg-[#e2f3ed] text-[#166650] [--dot:#249a77] dark:bg-[#249a77]/20 dark:text-[#8fdcc3]",
  purple: "bg-[#eeeafb] text-[#6846a5] [--dot:#8d6ecf] dark:bg-[#8d6ecf]/20 dark:text-[#c9b8f2]",
  blue: "bg-[#e8f0fb] text-[#345f91] [--dot:#528ac8] dark:bg-[#528ac8]/20 dark:text-[#a9c9ee]",
  gold: "bg-[#fff1d7] text-[#88510e] [--dot:#d99225] dark:bg-[#d99225]/20 dark:text-[#f0c987]",
  pink: "bg-[#f8e9ef] text-[#852d50] [--dot:#a23d65] dark:bg-[#a23d65]/25 dark:text-[#f0b3c9]",
  red: "bg-[#ffeded] text-[#a92c3d] [--dot:#df596e] dark:bg-[#df596e]/20 dark:text-[#f5a9b4]",
  grey: "bg-[#efeff1] text-[#5f5662] [--dot:#918793] dark:bg-white/10 dark:text-[#cfc6d0]",
} as const;
export type LookTone = keyof typeof LOOK_TONES;
const TONE_ORDER: readonly LookTone[] = ["gold", "pink", "purple", "teal", "blue"];
/** A steady pastel family for a name or an id: the same person always gets the same colour. */
export function lookToneFor(seed: string | null | undefined): LookTone {
  const text = seed ?? "";
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = (h << 5) - h + text.charCodeAt(i);
    h |= 0;
  }
  return TONE_ORDER[Math.abs(h) % TONE_ORDER.length]!;
}
/** A status badge: pastel ground, 7px corners. Add a LOOK_TONES colour and put LOOK_BADGE_DOT inside it. */
export const LOOK_BADGE =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[7px] px-[9px] py-1 text-[11.75px] font-[610] leading-[1.4]";
/** The dot at the start of a badge (an empty <i> or <span>). */
export const LOOK_BADGE_DOT = "size-1.5 shrink-0 rounded-full bg-[color:var(--dot,currentColor)]";
/** An initials circle (34px). Add a LOOK_TONES colour. */
export const LOOK_FACE =
  "inline-grid size-[34px] shrink-0 place-items-center rounded-full text-[12px] font-[650] leading-none tracking-[0.005em]";
/** The same box with 10px corners, for an icon beside a row's words. */
export const LOOK_ICON_TILE =
  "inline-grid size-[34px] shrink-0 place-items-center rounded-[10px] text-[12px] font-[650] leading-none [&>svg]:size-[17px]";

// ---- Rows, heroes and the line under a page --------------------------------------------

/** A row in a card that opens something: icon or initials, two lines of words, an arrow. */
export const LOOK_LINE =
  "flex w-full min-w-0 items-center gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 text-left transition-colors first:border-t-0 hover:bg-[color:var(--look-hover,transparent)] sm:px-[22px]";
/** The wine card for the one big number of a page (bank balance, a target). White words. */
export const LOOK_HERO =
  "flex min-w-0 flex-col justify-between gap-[27px] overflow-hidden rounded-[13px] bg-[linear-gradient(105deg,#341124,#4a172e_45%,#5a1d36)] p-5 text-white sm:rounded-[15px] sm:p-[31px]";
/** The small gold capitals at the top of a hero card. */
export const LOOK_HERO_EYEBROW = "text-[11px] font-[650] uppercase tracking-[0.115em] text-[#f5d5ab]";
/** The hero's number, in the title face. */
export const LOOK_HERO_FIGURE = "font-serif text-[39px] font-[510] leading-[1.06] tracking-[-0.046em] sm:text-[length:clamp(42px,3.7vw,68px)]";
/** The "Related work" line under a page: quiet words, then wine links. */
export const LOOK_RELATED = "flex flex-wrap items-center gap-x-[18px] gap-y-2 py-1 text-[12.6px] text-[#746773] dark:text-muted-foreground";
export const LOOK_RELATED_LINK =
  "inline-flex min-h-10 items-center gap-[5px] font-[570] text-primary underline-offset-4 outline-none hover:underline focus-visible:underline sm:min-h-8 pointer-coarse:min-h-10!";

// ---- Boards (columns of cards) ------------------------------------------------------------
// The design's board (Hall Owners, Deal Board): quiet grey columns with a thin
// coloured top edge, a name and a count, and white cards inside.

/** The row of columns: scrolls sideways when the columns do not fit. */
export const LOOK_BOARD = "flex min-w-0 items-start gap-[10px] overflow-x-auto overscroll-x-contain pb-2 sm:gap-[14px]";
/** One column. Add a LOOK_LANE_EDGES colour for its top edge. */
export const LOOK_LANE =
  "grid min-h-[156px] w-[264px] shrink-0 content-start gap-[11px] rounded-[14px] border-t-[3px] bg-[#eeecec] p-2 dark:bg-white/[0.045] sm:p-[11px]";
/** The four top-edge colours, used in turn: LOOK_LANE_EDGES[i % 4]. */
export const LOOK_LANE_EDGES = ["border-t-[#998ba9]", "border-t-[#c9954b]", "border-t-[#48957b]", "border-t-[#9b4361]"] as const;
/** A column's heading row: the name on the left, the count (LOOK_COUNT + LOOK_COUNT_OFF) on the right. */
export const LOOK_LANE_HEAD = "flex items-center justify-between gap-2 px-[3px] pt-[3px] text-[13.5px] font-[650] tracking-[-0.01em] text-foreground";
/** A card in a column: a small line, the name, then a foot row after a hairline. */
export const LOOK_TICKET =
  "flex w-full min-w-0 flex-col items-start gap-1.5 rounded-[11px] border border-[#e5e0e0] bg-card p-3 text-left shadow-[0_2px_2px_#21061905] outline-none transition-[border-color,box-shadow] [overflow-wrap:anywhere] hover:border-[#bb879b] hover:shadow-[0_3px_9px_#381a2610] focus-visible:ring-2 focus-visible:ring-ring dark:border-border dark:hover:border-primary/50 sm:p-[15px]";
