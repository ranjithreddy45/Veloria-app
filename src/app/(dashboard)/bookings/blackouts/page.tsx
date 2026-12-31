import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { ArrowLeftIcon, BanIcon } from "lucide-react";

import { getBlackoutDates, getVenues } from "@/actions/booking.actions";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import {
  BlackoutManager,
  type BlackoutEntry,
  type BlackoutVenue,
} from "./_components/blackout-manager";

export const metadata: Metadata = { title: "Blackout Dates" };

// ============================================================
// Blackout Dates Page
// ============================================================

export default async function BlackoutsPage() {
  // The page had no guard at all: anyone signed in could open it and every
  // button then failed in the action. Gate it on the same pair the actions
  // accept, so the people who can block a date are exactly the people who can
  // reach this screen.
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!session?.user) redirect("/sign-in");
  if (!hasPermission(role, "bookings:blackout") && !hasPermission(role, "settings:venues")) {
    redirect("/not-authorized");
  }

  const [blackoutsResult, venuesResult] = await Promise.all([
    getBlackoutDates(),
    getVenues(),
  ]);

  const blackouts = (
    blackoutsResult.success ? blackoutsResult.data : []
  ) as BlackoutEntry[];

  const venues: BlackoutVenue[] = (
    venuesResult.success ? venuesResult.data : []
  )
    .filter((v: { isActive?: boolean }) => v.isActive !== false)
    .map((v: { id: string; name: string }) => ({ id: v.id, name: v.name }));

  return (
    <div className="space-y-6">
      <PageHeader
        aura
        icon={BanIcon}
        accent="rose"
        eyebrow={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-foreground/80">
              <span className="font-semibold tabular-nums">{blackouts.length}</span> blocked date{blackouts.length === 1 ? "" : "s"}
            </span>
          </div>
        }
        title="Blackout dates"
        description="Dates and slots held back from sale — maintenance, private use or anything you never want auto-booked."
      >
        <Link href="/bookings/calendar" className={LOOK_BUTTON}>
          <ArrowLeftIcon className="size-4" />
          Calendar
        </Link>
      </PageHeader>

      <BlackoutManager blackouts={blackouts} venues={venues} />
    </div>
  );
}
