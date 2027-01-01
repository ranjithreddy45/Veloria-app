import type { Metadata } from "next";
import { istDateKey } from "@/lib/home/ist";
import { AvailabilityBoard } from "./_components/availability-board";

export const metadata: Metadata = { title: "Slot Availability" };

export default function AvailabilityPage() {
  // India's today: the server runs on UTC, so until 5:30 am its own day is still yesterday.
  const today = istDateKey(new Date());
  return (
    // The title lives in the board: its day stepper sits beside it.
    <AvailabilityBoard initialDate={today} />
  );
}
