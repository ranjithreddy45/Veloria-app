import type { Metadata } from "next";
import { getVenues } from "@/actions/booking.actions";
import { getVenueHierarchy } from "@/actions/multi-venue.actions";
import { getPublicPhotoCountsByVenue } from "@/actions/gallery.actions";
import { PageHelp } from "@/lib/page-help";
import { VenuesList } from "./_components/venues-list";
import { VenueHierarchy } from "./_components/venue-hierarchy";
import { VenuePublicInfoEditor } from "./_components/venue-public-info-editor";

export const metadata: Metadata = { title: "Venue Management" };

// ============================================================
// Venues Management Page
// ============================================================

export default async function VenuesPage() {
  const [venuesResult, hierarchyResult, photoCounts] = await Promise.all([
    getVenues({ activeOnly: false, includeTaxSlabs: true }), // management screen — inactive venues and GST rates too
    getVenueHierarchy(),
    getPublicPhotoCountsByVenue(),
  ]);

  const venues = venuesResult.success ? venuesResult.data : [];
  const hierarchyVenues = hierarchyResult.success ? hierarchyResult.data : [];

  return (
    <div className="space-y-6">
      {/* VenuesList draws the page title, so "Add venue" can sit beside it. */}
      <VenuesList venues={venues} help={<PageHelp id="venues" />} />
      <VenuePublicInfoEditor venues={venues} photoCounts={photoCounts} />
      <VenueHierarchy venues={hierarchyVenues} />
    </div>
  );
}
