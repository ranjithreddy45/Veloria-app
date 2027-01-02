import type { Metadata } from "next";
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { getPortalGuestList } from "@/actions/portal-guest.actions";
import { getPortalBooking } from "@/actions/portal.actions";
import { bookingInviteRefusal } from "@/lib/guests/invitation-send";
import { INDIA_TZ } from "@/lib/india-time";
import { PortalGuestManager, type PortalGuest } from "../_components/portal-guest-manager";

export const metadata: Metadata = { title: "Guest List" };

export default async function PortalGuestBookingPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/sign-in");
  const { bookingId } = await params;

  // Both reads are scoped to the signed-in host's verified contacts.
  const [res, ownBooking] = await Promise.all([
    getPortalGuestList(bookingId),
    getPortalBooking(session.user.id, bookingId),
  ]);
  if (!res.success) notFound(); // not the host's booking → 404 (never leak existence)

  const { booking, guests, stats } = res.data as {
    booking: { id: string; eventName: string; date: string; venueName: string };
    guests: PortalGuest[];
    stats: { total: number; invited: number; accepted: number; declined: number; pending: number; sent: number };
  };
  const when = new Date(booking.date).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: INDIA_TZ });
  // The send path refuses a booking that isn't committed (HOLD, CANCELLED, COMPLETED), so the manager
  // gives the server's own reason instead of offering Send. A status that can't be read hides Send too.
  const invitesBlockedReason = bookingInviteRefusal(ownBooking?.status ?? "");

  return (
    <div className="space-y-10">
      <Link
        href="/portal/guests"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-body transition-colors"
      >
        <ArrowLeft className="size-3.5" /> All events
      </Link>
      <PageHeader classic
        eyebrow="Your account"
        title={`Guests — ${booking.eventName}`}
        description={`${booking.venueName} · ${when}. ${
          invitesBlockedReason ? "Keep your guest list in one place." : "Invite the people you love and watch the replies come in."
        }`}
      />
      <PortalGuestManager
        bookingId={booking.id}
        eventName={booking.eventName}
        guests={guests}
        stats={stats}
        invitesBlockedReason={invitesBlockedReason}
      />
    </div>
  );
}
