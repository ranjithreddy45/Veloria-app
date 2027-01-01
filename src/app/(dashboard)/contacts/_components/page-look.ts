// ============================================================
// Page-level look helpers for the contacts, calendar, pipeline, CRM and
// WhatsApp pages.
// ------------------------------------------------------------
// The look itself lives in src/lib/ui/workspace-look.ts. These strings only
// carry it onto pieces a page does not own: a shared panel that draws its own
// <Card>, or a shared dialog button that draws its own <Button>. Put the class
// on a wrapper and everything inside takes the page's card and button shape,
// without restyling the primitive for the rest of the app.
//
// Every string is a full literal so Tailwind can read it. Colours are theme
// tokens, so dark mode follows.
// ============================================================

/** Cards drawn by shared panels inside the wrapper take the look's card: 17px corners, a 1px border, a soft shadow. Shape only; each card keeps its own padding. */
export const CARDS_IN_LOOK =
  "[&_[data-slot=card]]:rounded-[15px] [&_[data-slot=card]]:border [&_[data-slot=card]]:border-border [&_[data-slot=card]]:bg-card [&_[data-slot=card]]:shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04] [&_[data-slot=card]]:backdrop-blur-none [&_[data-slot=card-title]]:text-[17px] [&_[data-slot=card-title]]:font-[675] [&_[data-slot=card-title]]:leading-snug [&_[data-slot=card-title]]:tracking-[-0.03em]";

/** With CARDS_IN_LOOK, on a page whose cards all use the plain header + content layout: the look's 20px card padding. */
export const CARD_PADS_IN_LOOK =
  "[&_[data-slot=card]]:gap-4 [&_[data-slot=card]]:py-5 [&_[data-slot=card-header]]:px-5 [&_[data-slot=card-content]]:px-5";

/** Buttons and selects drawn by shared pieces inside the wrapper take the look's 40px, 10px-corner shape. Colour is only set on the plain outlined ones. */
export const BUTTONS_IN_LOOK =
  "[&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:h-10 [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:gap-2 [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:rounded-[10px] [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:px-[15px] [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:text-[13px] [&_:is(button,a)[data-variant][data-size]:not([data-size^=icon])]:font-semibold [&_:is(button,a)[data-variant][data-size]>svg]:mr-0 [&_:is(button,a)[data-variant][data-size]>svg]:ml-0 [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:bg-card! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:shadow-[0_1px_2px_rgba(52,32,40,0.04)]! [&_:is(button,a)[data-variant][data-size][data-variant=outline]]:backdrop-blur-none [&_[data-slot=select-trigger]]:h-10 [&_[data-slot=select-trigger]]:rounded-[10px]";
