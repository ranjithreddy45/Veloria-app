// ============================================================
// The Finance pages' bridge to the page look (src/lib/ui/workspace-look.ts).
// ------------------------------------------------------------
// The look's own pieces (LOOK_BUTTON, LOOK_CARD, SectionCard, ListCard) are
// used wherever a page builds its own markup. These two strings are for the
// places that still hold the shared <Button> and <Card> primitives, which the
// finished pages also use and so cannot be restyled at the source:
//
//   HEAD_BUTTONS  on the box around a heading's (or a card head's) buttons:
//                 every <Button> inside takes the look's 40px shape. An
//                 outlined one becomes the white bordered button, a filled one
//                 the plum main action. Some of those buttons live in dialog
//                 files the lead page shares, so they are shaped from here.
//   CARD_LOOK     as the className of a <Card>: the look's white card (17px
//                 corners, 1px border, soft shadow) and its 15.5px bold title.
//                 On a phone every <Button> inside is at least 40px tall.
//
// Same values as LOOK_BUTTON / LOOK_BUTTON_MAIN / LOOK_CARD / LOOK_CARD_TITLE.
// Every class is a full literal so Tailwind can read it.
// ============================================================

// A dialog trigger overwrites its child's data-slot, so a <Button> is told by
// the data-variant and data-size it always carries.
export const HEAD_BUTTONS =
  "[&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:h-10! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:gap-2! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:rounded-[10px]! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:px-[15px]! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:text-[13px]! [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:font-semibold! [&_:is(button,a)[data-variant][data-size][data-size^=icon]]:size-10! [&_:is(button,a)[data-variant][data-size][data-size^=icon]]:rounded-[10px]! [&_:is(button,a)[data-variant][data-size]>svg]:mr-0! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:border-border! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:bg-card! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:shadow-[0_1px_2px_rgba(52,32,40,0.04)]! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:backdrop-blur-none! [&_:is(button,a)[data-variant][data-size][data-variant=outline]:hover]:border-primary! [&_:is(button,a)[data-variant][data-size][data-variant=outline]:hover]:bg-accent! [&_:is(button,a)[data-variant][data-size][data-variant=default]]:bg-[linear-gradient(115deg,#9b2855,#71133c)]! [&_:is(button,a)[data-variant][data-size][data-variant=default]]:font-bold! [&_:is(button,a)[data-variant][data-size][data-variant=default]]:text-white! [&_:is(button,a)[data-variant][data-size][data-variant=default]]:shadow-[0_2px_4px_rgba(105,20,48,0.12)]! [&_[data-slot=select-trigger]]:h-10! [&_[data-slot=select-trigger]]:rounded-[10px]!";

export const CARD_LOOK =
  "gap-4 rounded-[15px] border border-border bg-card py-5 shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04]! backdrop-blur-none! [&_[data-slot=card-title]]:text-[17px] [&_[data-slot=card-title]]:font-[675] [&_[data-slot=card-title]]:leading-snug [&_[data-slot=card-title]]:tracking-[-0.03em] max-sm:[&_:is(button,a)[data-variant][data-size]:not([data-size^=icon]):not([data-size=xs])]:min-h-10 max-sm:[&_:is(button,a)[data-variant][data-size^=icon]:not([data-size=icon-xs])]:size-10";

/**
 * On the box around rows that hold small <Button>s (a SectionCard body): on a
 * phone every one of them is at least 40px tall, as inside CARD_LOOK.
 */
export const PHONE_TAPS =
  "max-sm:[&_:is(button,a)[data-variant][data-size]:not([data-size^=icon]):not([data-size=xs])]:min-h-10 max-sm:[&_:is(button,a)[data-variant][data-size^=icon]:not([data-size=icon-xs])]:size-10";

/** A row of a flush SectionCard that does not open anything by itself: words on the left, buttons on the right. */
export const CARD_ROW =
  "flex flex-col gap-2.5 border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 first:border-t-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-[22px]";
