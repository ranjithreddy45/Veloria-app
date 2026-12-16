import type { Metadata } from "next";
import { auth } from "@/../auth";
import { leadFormOptions } from "@/lib/crm-venue-leads/pickers";
import { UserPlus as UserPlusIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { LeadForm } from "../_components/lead-form";

export const metadata: Metadata = { title: "New Lead" };

// ============================================================
// Create Lead Page
// ============================================================

export default async function NewLeadPage() {
  // Contacts, venues and possible owners for the form. CRM venue scope: a
  // Customer Relationship Manager is offered only their venues' contacts and
  // their own venues; every other role gets the same lists as before.
  const session = await auth();
  const { contacts, venues, users } = await leadFormOptions(session?.user);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={UserPlusIcon}
        accent="blue"
        eyebrow="CRM · Lead"
        title="New Lead"
        description="Capture a new enquiry — the event, the budget and who owns it."
      />
      <div className="mx-auto max-w-3xl">
        <LeadForm contacts={contacts} venues={venues} users={users} />
      </div>
    </div>
  );
}
