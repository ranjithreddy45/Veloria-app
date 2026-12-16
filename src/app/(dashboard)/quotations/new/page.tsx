import { formatContactAddress } from "@/lib/sales/client-address";
import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { auth } from "@/../auth";
import { leadScopeWhere, venueScopeFor } from "@/lib/crm-venue/scope";
import { withScope } from "@/lib/crm-venue-sales/guards";
import { FileTextIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { QUOTE_CATALOG } from "@/lib/sales/quotation-calc";
import { SLOT_NAME } from "@/lib/sales/slot";
import { QuotationCalculator } from "../_components/quotation-calculator";

export const metadata: Metadata = { title: "New Quotation" };

export default async function NewQuotationPage({
  searchParams,
}: {
  searchParams: Promise<{ leadId?: string }>;
}) {
  const { leadId } = await searchParams;

  // CRM venue scope: a CRM picks only its own leads and venues ({} otherwise).
  const session = await auth();
  const scope = await venueScopeFor(session?.user);
  const leadScope = leadScopeWhere(scope);
  const venueScope = scope.scoped ? { id: { in: scope.venueIds } } : {};

  // Field shape shared by the dropdown list and the single-lead lookup below.
  const leadSelect = {
    id: true,
    title: true,
    contactId: true,
    eventType: true,
    eventDate: true,
    guestCount: true,
    slot: true,
    preferredVenueId: true,
    contact: {
      select: { firstName: true, lastName: true, phone: true, email: true, address: true, city: true, state: true, pincode: true },
    },
  } as const;

  const [leadsRaw, venues, targetLead] = await Promise.all([
    prisma.lead.findMany({
      where: withScope<Prisma.LeadWhereInput>({ deletedAt: null, status: { notIn: ["WON", "LOST"] } }, leadScope),
      select: leadSelect,
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
    prisma.venue.findMany({
      where: { isActive: true, ...venueScope },
      select: {
        id: true,
        name: true,
        inHouseCateringRequired: true,
        inHouseCateringNote: true,
        // The GST rates this property offers. The calculator preselects the
        // default one and asks when a property has more than one.
        taxSlabs: {
          where: { isActive: true },
          orderBy: [{ isDefault: "desc" }, { name: "asc" }],
          select: {
            id: true,
            name: true,
            cgstRate: true,
            sgstRate: true,
            igstRate: true,
            isDefault: true,
          },
        },
      },
      orderBy: { name: "asc" },
    }),
    // Always resolve the lead we were sent from, even if it falls outside the
    // 300-row / non-WON-LOST window above. Without this, quoting from an older
    // or already-closed lead silently dropped the link and the quotation saved
    // unassigned — the dropdown never held the lead, so it couldn't prefill.
    leadId
      ? prisma.lead.findFirst({
          where: withScope<Prisma.LeadWhereInput>({ id: leadId, deletedAt: null }, leadScope),
          select: leadSelect,
        })
      : Promise.resolve(null),
  ]);

  // Merge the target lead into the option list if the window missed it, so the
  // "Link to Lead" picker can display it as the selected value.
  const leadsForOptions =
    targetLead && !leadsRaw.some((l) => l.id === targetLead.id)
      ? [targetLead, ...leadsRaw]
      : leadsRaw;

  const leads = leadsForOptions.map((l) => ({
    id: l.id,
    title: l.title,
    contactId: l.contactId,
    clientName: [l.contact?.firstName, l.contact?.lastName].filter(Boolean).join(" ") || null,
    clientPhone: l.contact?.phone ?? null,
    clientEmail: l.contact?.email ?? null,
    clientAddress: formatContactAddress(l.contact),
  }));

  // The lead stores its slot as "Lunch"/"Dinner" (lead.schema.ts); the quotation
  // time-slot picker's options are the slot names in QUOTE_CATALOG.timeSlots
  // ("Morning", "Afternoon", "Evening", "Full Day"). Lunch is the Afternoon slot
  // and Dinner the Evening slot (src/lib/sales/slot.ts). Return the picker's exact
  // option so the prefill lands on it (otherwise the dropdown silently shows
  // blank); a value that isn't an option leaves the picker empty, never a guess.
  const mapSlotToTimeSlot = (slot?: string | null): string | undefined => {
    const s = slot?.trim().toLowerCase();
    if (!s) return undefined;
    let wanted = s;
    if (s.includes("lunch")) wanted = SLOT_NAME.AFTERNOON;
    else if (s.includes("dinner")) wanted = SLOT_NAME.EVENING;
    else if (s.includes("full")) wanted = SLOT_NAME.FULL_DAY;
    return QUOTE_CATALOG.timeSlots.find((option) => option.toLowerCase() === wanted.toLowerCase());
  };

  // Optional prefill from ?leadId= ("Create Quotation" on a lead). The empty
  // `id` keeps this a CREATE flow. We carry over everything the team already
  // collected on the lead — customer, event details and guest count — so the
  // rep only has to pick packages and pricing.
  const preRaw = targetLead ?? undefined;
  const initial = preRaw
    ? {
        id: "",
        input: { guestCount: preRaw.guestCount ?? 0 },
        meta: {
          leadId: preRaw.id,
          contactId: preRaw.contactId,
          // CRM venue scope: a CRM owning one venue gets it preselected.
          venueId:
            preRaw.preferredVenueId ?? (scope.scoped && scope.venueIds.length === 1 ? scope.venueIds[0] : null),
          clientName:
            [preRaw.contact?.firstName, preRaw.contact?.lastName].filter(Boolean).join(" ") ||
            undefined,
          clientPhone: preRaw.contact?.phone ?? undefined,
          clientEmail: preRaw.contact?.email ?? undefined,
          clientAddress: formatContactAddress(preRaw.contact) ?? undefined,
          occasion: preRaw.eventType ?? undefined,
          eventDate: preRaw.eventDate ? preRaw.eventDate.toISOString() : null,
          timeSlot: mapSlotToTimeSlot(preRaw.slot),
        },
      }
    : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={FileTextIcon}
        accent="blue"
        eyebrow="Sales · Pricing"
        title="New Quotation"
        description="Build an event quotation with the calculator, then submit it for approval."
      />
      <QuotationCalculator leads={leads} venues={venues} initial={initial} />
    </div>
  );
}
