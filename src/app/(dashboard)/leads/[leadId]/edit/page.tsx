import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/../auth";
import { leadFormOptions } from "@/lib/crm-venue-leads/pickers";
import { getLead } from "@/actions/lead.actions";
import { PencilIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { LeadForm } from "../../_components/lead-form";

export const metadata: Metadata = { title: "Edit Lead" };

// ============================================================
// Edit Lead Page
// ============================================================

interface EditLeadPageProps {
  params: Promise<{ leadId: string }>;
}

export default async function EditLeadPage({ params }: EditLeadPageProps) {
  const { leadId } = await params;

  const [leadResult, session] = await Promise.all([getLead(leadId), auth()]);

  if (!leadResult.success || !leadResult.data) {
    notFound();
  }
  // Not theirs to change: the lead page says whose it is.
  if (!leadResult.mayChange) redirect(`/leads/${leadId}`);

  // Pickers. CRM venue scope: a Customer Relationship Manager is offered
  // only their venues' contacts and venues (plus this lead's own); every other
  // role gets the same lists as before.
  const { contacts, venues, users } = await leadFormOptions(session?.user, {
    contactId: leadResult.data.contact?.id ?? null,
    venueId: leadResult.data.preferredVenueId ?? null,
  });

  const lead = leadResult.data;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={PencilIcon}
        accent="blue"
        eyebrow="CRM · Lead"
        title="Edit Lead"
        description={`Editing "${lead.title}"`}
      />
      <div className="mx-auto max-w-3xl">
        <LeadForm
          contacts={contacts}
          venues={venues}
          users={users}
          lead={{
            id: lead.id,
            title: lead.title,
            contactId: lead.contact.id,
            source: lead.source,
            eventType: lead.eventType,
            eventDate: lead.eventDate,
            guestCount: lead.guestCount,
            estimatedValue: lead.estimatedValue ? Number(lead.estimatedValue) : null,
            preferredVenueId: lead.preferredVenueId ?? null,
            area: lead.area ?? null,
            assignedToId: lead.assignedToId ?? null,
            slot: lead.slot ?? null,
            vegNonVeg: lead.vegNonVeg ?? null,
            perPlateBudget: lead.perPlateBudget ? Number(lead.perPlateBudget) : null,
            description: lead.description,
            images: lead.images ?? [],
          }}
        />
      </div>
    </div>
  );
}
