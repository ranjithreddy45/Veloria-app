import type React from "react";

// ============================================================
// LookScope: the HR, hiring, performance and survey pages' cards in the new
// look (the same wrapper bookings/_components/look-scope.tsx gives the
// bookings pages; kept as its own copy so the two groups can change apart).
// ------------------------------------------------------------
// These pages are built from the shared <Card> (glass, 22px corners, a deep
// drop shadow). The finished pages use that same Card, so it cannot be
// restyled for everyone. This wrapper gives every Card BELOW it the shape
// written down in src/lib/ui/workspace-look.ts (LOOK_CARD, LOOK_CARD_TITLE):
// 15px corners, a 1px edge, a very soft shadow, a solid card colour and a
// 17px title. Nothing else changes.
//
// - The edge is the Card's own 1px border, set for every staff card in
//   globals.css ("Interactive design", in the components layer), so a Card
//   with its own coloured border (a severity stripe, a warning outline)
//   keeps it.
// - A Card that sets its own background colour keeps that colour.
// - The wrapper is `display: contents`: it adds no box, so page layout is
//   exactly as it was.
//
// Each folder's layout.tsx wraps its pages in this. If the shared Card ever
// takes the new look itself, delete this file and those layouts.
// ============================================================

const CARDS_IN_THE_LOOK =
  "contents [&_[data-slot=card]]:rounded-[15px] [&_[data-slot=card]]:shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04] [&_[data-slot=card]]:[backdrop-filter:none] [&_[data-slot=card]:not([class*=bg-])]:bg-card [&_[data-slot=card]:not([class*=gap-0])]:gap-4 [&_[data-slot=card]:not([class*=py-0])]:py-5 [&_[data-slot=card-title]]:text-[17px] [&_[data-slot=card-title]]:font-[675] [&_[data-slot=card-title]]:leading-snug [&_[data-slot=card-title]]:tracking-[-0.03em]";

export function LookScope({ children }: { children: React.ReactNode }) {
  return <div className={CARDS_IN_THE_LOOK}>{children}</div>;
}
