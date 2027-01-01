import type { Metadata } from "next";

import { getGalleryItems } from "@/actions/gallery.actions";
import { getVenues } from "@/actions/booking.actions";
import { PageHelp } from "@/lib/page-help";
import { GalleryGrid } from "./_components/gallery-grid";

export const metadata: Metadata = { title: "Gallery" };

// ============================================================
// Gallery List Page
// ============================================================

export default async function GalleryPage({
  searchParams,
}: {
  searchParams: Promise<{ venue?: string }>;
}) {
  // ?venue=<id> comes from "Add photos" on Settings → Venues, so the team lands
  // on that hall's photos instead of the whole library.
  const [{ venue }, itemsResult, venuesResult] = await Promise.all([
    searchParams,
    getGalleryItems(),
    getVenues(),
  ]);

  const items = itemsResult.success ? itemsResult.data.data : [];
  const venues = venuesResult.success ? venuesResult.data : [];

  return (
    <div className="space-y-6">
      {/* The title block is drawn by the grid, so its "Add item" button sits beside the title. */}
      <GalleryGrid
        data={items}
        venues={venues}
        initialVenueId={venue ?? null}
        heading={{
          title: "Gallery",
          description: "Browse and organise photos and videos by venue, and choose which ones customers see.",
          help: <PageHelp id="gallery" />,
        }}
      />
    </div>
  );
}
