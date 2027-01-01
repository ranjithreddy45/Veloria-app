import type { Metadata } from "next";
import { AvailabilityBoard } from "./_components/availability-board";

export const metadata: Metadata = { title: "Slot Availability" };

export default function AvailabilityPage() {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return (
    // The title lives in the board: its day stepper sits beside it.
    <AvailabilityBoard initialDate={today} />
  );
}
