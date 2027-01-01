import type React from "react";
import { LookScope } from "@/app/(dashboard)/bookings/_components/look-scope";

// Draws this section's cards in the new page look (see LookScope).
export default function SectionLookLayout({ children }: { children: React.ReactNode }) {
  return <LookScope>{children}</LookScope>;
}
