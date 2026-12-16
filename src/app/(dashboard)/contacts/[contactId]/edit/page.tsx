import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getContact } from "@/actions/contact.actions";
import { getVenues } from "@/actions/booking.actions";
import { auth } from "@/../auth";
import { isVenueScopedRole } from "@/lib/roles";
import { PencilIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ContactForm } from "../../_components/contact-form";

export const metadata: Metadata = { title: "Edit Contact" };

// ============================================================
// Edit Contact Page
// ============================================================

interface EditContactPageProps {
  params: Promise<{ contactId: string }>;
}

export default async function EditContactPage({
  params,
}: EditContactPageProps) {
  const { contactId } = await params;
  const [result, venuesResult, session] = await Promise.all([
    getContact(contactId),
    getVenues({ activeOnly: true }),
    auth(),
  ]);

  if (!result.success || !result.data) {
    notFound();
  }

  const contact = result.data;
  const venues = venuesResult.success
    ? venuesResult.data.map((v) => ({ id: v.id, name: v.name }))
    : [];
  // CRM venue scope: getVenues lists only a CRM's own venues. A contact they
  // can see through a lead assigned to them may carry another venue; keep it
  // in the picker so the form shows (and re-sends) the unchanged value. Other
  // roles: no change.
  const keepVenue = contact.enquiryVenue;
  if (
    isVenueScopedRole(session?.user?.role) &&
    keepVenue &&
    !venues.some((v) => v.id === keepVenue.id)
  ) {
    venues.push({ id: keepVenue.id, name: keepVenue.name });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={PencilIcon}
        accent="blue"
        eyebrow="CRM · Contact"
        title="Edit Contact"
        description={`Editing ${contact.firstName} ${contact.lastName}`}
      />
      <div className="mx-auto max-w-3xl">
        <ContactForm contact={contact} venues={venues} />
      </div>
    </div>
  );
}
