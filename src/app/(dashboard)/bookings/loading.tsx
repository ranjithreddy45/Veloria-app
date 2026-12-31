import { LandingListSkeleton } from "@/components/shared/landing-list-skeleton";

// The bookings header has one action, the New booking pill, in its action
// slot, and no line above the title (its counts are in the list card's tabs
// and the number tiles), so the skeleton reserves the pill and no eyebrow.
//
// This file is also the loading state of the /bookings child routes (new,
// the calendar, blackouts, and every page of a single booking), none of which
// has a loading.tsx of its own. Their headers have no action cluster, so
// LandingListSkeleton reserves the pill on /bookings only.
export default function Loading() {
  return <LandingListSkeleton landing="/bookings" headerActions={1} />;
}
