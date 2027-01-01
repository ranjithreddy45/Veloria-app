// ============================================================
// The look's card, for a whole page at once.
// ------------------------------------------------------------
// Put LOOK_CARDS_INSIDE on a page's outer <div>. Every <Card> under it (the
// page's own and the ones inside shared panels the page only places) is then
// drawn as the card of src/lib/ui/workspace-look.ts (LOOK_CARD): the card
// colour, a 1px line, the very soft shadow, 17px corners. Card titles take
// LOOK_CARD_TITLE's size and weight.
//
// How: <Card> is drawn by the `surface-glass` utility, which reads three
// variables (globals.css). Setting them here changes the material for this
// page only; dialogs and menus open outside the page and keep theirs. The line
// is the material's own inset ring, so a card that sets its own border or
// background colour (a warning card, a coloured left edge) keeps it. A box
// that already draws a 1px border (a number tile) gets no second line.
//
// Every value is LOOK_CARD's. Full literals, so Tailwind can read them.
// ============================================================

export const LOOK_CARDS_INSIDE =
  "[--glass-fill:var(--card)] [--glass-edge:var(--border)] [--glass-drop:0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04] [&_.surface-glass.border]:[--glass-edge:transparent] [&_[data-slot=card]]:rounded-[15px] [&_[data-slot=card-title]]:text-[17px] [&_[data-slot=card-title]]:font-[675] [&_[data-slot=card-title]]:leading-snug [&_[data-slot=card-title]]:tracking-[-0.03em]";

/** A <CardTitle> in the look: LOOK_CARD_TITLE's size and weight (safe inside cn()). */
export const LOOK_CARD_TITLE_IN_CARD = "text-[17px] font-[675] leading-snug tracking-[-0.03em]";
