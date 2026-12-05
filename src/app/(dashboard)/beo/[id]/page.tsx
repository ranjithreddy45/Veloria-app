import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/../auth";
import { getBeo, type BeoDetail } from "@/actions/beo.actions";
import { hasPermission } from "@/lib/permissions";
import { BeoDetailView } from "./_components/beo-detail";
import { getBookingCovers } from "@/actions/event-covers.actions";
import { CoversPanel } from "@/components/operations/covers-panel";

export const metadata: Metadata = { title: "Function Sheet" };

export default async function BeoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [res, session] = await Promise.all([getBeo(id), auth()]);
  if (!res.success) notFound();
  const role = (session?.user as { role?: string } | undefined)?.role;
  const canWrite = !!role && hasPermission(role, "beo:write");
  // Vendor-package freeze/remove is gated server-side on operations:update.
  const canEditPackages = !!role && hasPermission(role, "operations:update");
  const beo = res.data as BeoDetail;

  // Contracted vs confirmed heads. The sheet was stamped with the contracted
  // count at creation, before any RSVP existed, so both numbers are shown and
  // a person decides which one the kitchen cooks to.
  const covers = await getBookingCovers(beo.bookingId);

  // The panel renders under the sheet's header, not above it: the header
  // comes first on every page, and the panel's height depends on the guest
  // list, so above the header it would push the title down after it had
  // first painted.
  return (
    <BeoDetailView
      beo={beo}
      canWrite={canWrite}
      canEditPackages={canEditPackages}
      coversPanel={
        covers.success && covers.data.beo ? (
          <CoversPanel
            target="beo"
            targetId={covers.data.beo.id}
            covers={covers.data.beo.covers}
            coversSource={covers.data.beo.coversSource}
            headcount={covers.data.headcount}
            noGuestList={covers.data.noGuestList}
            canEdit={canWrite && beo.status !== "LOCKED"}
          />
        ) : null
      }
    />
  );
}
