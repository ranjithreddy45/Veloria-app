import { formatContactAddress } from "@/lib/sales/client-address";
import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { auth } from "@/../auth";
import { leadScopeWhere, quotationInScope, venueScopeFor } from "@/lib/crm-venue/scope";
import { withScope } from "@/lib/crm-venue-sales/guards";
import { FileTextIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { QUOTE_CATALOG, type PackageLine, type QuotationInput } from "@/lib/sales/quotation-calc";
import { SLOT_NAME } from "@/lib/sales/slot";
import { hasPermission } from "@/lib/permissions";
import { getQuotePackageOptions } from "@/actions/quote-packages.actions";
import { istDayKey, planLineQty, stepVendors } from "@/lib/sales/lead-journey";
import { QuotationCalculator } from "../_components/quotation-calculator";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { BLOCKING_QUOTE_STATUSES, findBlockingQuote } from "@/lib/sales/quote-duplicates";

export const metadata: Metadata = { title: "New Quotation" };

export default async function NewQuotationPage({
  searchParams,
}: {
  searchParams: Promise<{ leadId?: string; separateEvent?: string }>;
}) {
  const { leadId, separateEvent } = await searchParams;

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

  // One live quotation per lead (lib/sales/quote-duplicates.ts): a lead that
  // already has one gets a pointer to it instead of a second builder. Only a
  // Sales Head may start one for a separate event (the server checks again).
  const role = session?.user?.role ?? "";
  const canApproveQuotes = hasPermission(role, "quotes:approve");
  const canReviseQuotes = hasPermission(role, "quotes:revise");
  const existingQuote = targetLead
    ? findBlockingQuote(
        await prisma.salesQuotation.findMany({
          where: {
            leadId: targetLead.id,
            supersededById: null,
            tierLabel: null,
            status: { in: [...BLOCKING_QUOTE_STATUSES] },
          },
          select: { id: true, quoteNumber: true, status: true, createdAt: true },
        })
      )
    : null;
  if (existingQuote && !(separateEvent === "1" && canApproveQuotes)) {
    // A venue-scoped viewer (CRM) may not be able to open it: say where it is.
    const existingVisible = await quotationInScope(scope, existingQuote.id);
    const statusWord: Record<string, string> = {
      DRAFT: "a draft",
      PENDING_APPROVAL: "waiting for approval",
      APPROVED: "approved",
      SENT: "sent to the customer",
      CONVERTED: "booked",
    };
    return (
      <div className="space-y-6">
        <PageHeader
          icon={FileTextIcon}
          accent="blue"
          eyebrow="Sales · Pricing"
          title="New Quotation"
          description="Build an event quotation with the calculator, then submit it for approval."
        />
        <div className="max-w-2xl space-y-3 rounded-xl border border-warning/30 bg-warning/5 p-5">
          <p className="font-medium">
            This lead already has quotation {existingQuote.quoteNumber} ({statusWord[existingQuote.status] ?? existingQuote.status}).
          </p>
          <p className="text-sm text-muted-foreground">
            A second quotation for the same event makes every total count it twice. Change the existing one instead:{" "}
            {!existingVisible
              ? "it is handled at another venue, so ask the Sales Head to change it."
              : existingQuote.status === "DRAFT"
                ? "it is still a draft, so you can edit it."
                : existingQuote.status === "PENDING_APPROVAL"
                  ? "ask the approver to approve it or return it for changes, then change that one."
                  : canReviseQuotes
                    ? "open it and use Edit quote."
                    : "open it and use Request revision, and a Sales Head will update it."}
          </p>
          <div className="flex flex-wrap gap-2">
            {existingVisible && (
              <Button asChild size="sm">
                <Link href={`/quotations/${existingQuote.id}`}>Open {existingQuote.quoteNumber}</Link>
              </Button>
            )}
            {canApproveQuotes && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/quotations/new?leadId=${encodeURIComponent(targetLead!.id)}&separateEvent=1`}>
                  New quotation for a separate event
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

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
  const preVenueId =
    preRaw?.preferredVenueId ?? (scope.scoped && scope.venueIds.length === 1 ? scope.venueIds[0] : null);

  // The lead page's Step 3 (vendors) and Step 4 (menu) choices, if any were
  // saved (LeadPlan). A lead without a plan gets exactly the pre-fill above.
  // Prices come from today's catalogue, not the saved snapshot (the server
  // re-prices on save and approval anyway), and choices not offered at the
  // quote's venue are listed instead of silently dropped by the calculator.
  let planInput: Partial<QuotationInput> = {};
  const droppedChoices: string[] = [];
  // Step 4's "Notes & details (shown to the customer)" → the quote's notes box.
  let planCustomerNotes: string | undefined;
  // Guarded: if the LeadPlan tables are missing (code deployed before
  // `prisma db push`) or a lookup fails, fall back to today's pre-fill instead
  // of failing "Create Quotation" for every lead.
  try {
    const plan =
      preRaw && hasPermission(session?.user?.role ?? "", "quotes:read")
        ? await prisma.leadPlan.findUnique({ where: { leadId: preRaw.id }, include: { vendors: true } })
        : null;
    if (preRaw && plan) {
      // Step 3's packages, plus Step 4's food-service packages (catering, live
      // counters, cakes …) when the lead is "with food".
      const withFood = plan.menuStatus === "SELECTED" && plan.foodMode === "WITH_FOOD";
      const wantVendors = [
        ...(plan.vendorsStatus === "SELECTED" ? stepVendors(plan.vendors, "vendors") : []),
        // Hall-only leads can still carry a cake / live counter / drinks.
        ...(plan.menuStatus === "SELECTED" || plan.menuStatus === "NOT_NEEDED" ? stepVendors(plan.vendors, "food") : []),
      ];
      // Older plans saved one caterer in cateringPackageId instead of a row.
      const wantCatering =
        withFood && plan.cateringPackageId && !wantVendors.some((v) => v.vendorPackageId === plan.cateringPackageId)
          ? plan.cateringPackageId
          : null;
      const [opts, cateringRow] = await Promise.all([
        wantVendors.length || wantCatering ? getQuotePackageOptions(preVenueId) : Promise.resolve([]),
        wantCatering
          ? prisma.vendorPackage.findUnique({ where: { id: wantCatering }, select: { name: true } })
          : Promise.resolve(null),
      ]);
      const byId = new Map(opts.map((o) => [o.id, o]));
      const wanted = [
        ...wantVendors.map((v) => ({ id: v.vendorPackageId, name: v.name, qty: v.qty })),
        ...(wantCatering ? [{ id: wantCatering, name: cateringRow?.name ?? "Catering package", qty: null }] : []),
      ];
      const packageLines: PackageLine[] = [];
      for (const w of wanted) {
        const o = byId.get(w.id);
        if (!o) {
          droppedChoices.push(w.name);
          continue;
        }
        packageLines.push({
          vendorPackageId: o.id,
          name: o.name,
          category: o.category,
          unitPrice: o.customerPrice,
          revisedUnitPrice: o.customerPrice,
          qty: planLineQty(o, w.qty, preRaw.guestCount),
          minPax: o.minPax ?? undefined,
        });
      }
      if (plan.menuStatus === "SELECTED" && plan.foodMode === "WITH_FOOD") {
        planInput = {
          foodMode: "WITH_FOOD",
          foodPackageId: plan.foodPackageId ?? undefined,
          foodPerPlateOverride: plan.foodPerPlateOverride != null ? Number(plan.foodPerPlateOverride) : undefined,
        };
      } else if (plan.menuStatus === "NOT_NEEDED") {
        planInput = {
          foodMode: "HALL_ONLY",
          ...(plan.hallRate ? { hallRate: plan.hallRate } : {}),
          ...(plan.hallHours ? { hallHours: plan.hallHours } : {}),
        };
      }
      if (packageLines.length) planInput.packageLines = packageLines;
      planCustomerNotes = plan.customerNotes?.trim() || undefined;
    }
  } catch (e) {
    console.error("[QUOTE_PREFILL_PLAN]", e);
    planInput = {};
    planCustomerNotes = undefined;
    droppedChoices.length = 0;
  }

  const initial = preRaw
    ? {
        id: "",
        input: { guestCount: preRaw.guestCount ?? 0, ...planInput },
        meta: {
          leadId: preRaw.id,
          contactId: preRaw.contactId,
          // CRM venue scope: a CRM owning one venue gets it preselected.
          venueId: preVenueId,
          clientName:
            [preRaw.contact?.firstName, preRaw.contact?.lastName].filter(Boolean).join(" ") ||
            undefined,
          clientPhone: preRaw.contact?.phone ?? undefined,
          clientEmail: preRaw.contact?.email ?? undefined,
          clientAddress: formatContactAddress(preRaw.contact) ?? undefined,
          occasion: preRaw.eventType ?? undefined,
          // The India calendar day the lead shows. The lead stores the
          // picker's IST midnight (18:30 UTC the day before), so the raw ISO
          // string's date is one day early.
          eventDate: preRaw.eventDate ? istDayKey(preRaw.eventDate) : null,
          timeSlot: mapSlotToTimeSlot(preRaw.slot),
          notes: planCustomerNotes,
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
      {droppedChoices.length > 0 && (
        <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-sm">
          {droppedChoices.length === 1
            ? "1 saved choice isn't offered at this venue"
            : `${droppedChoices.length} saved choices aren't offered at this venue`}
          : {droppedChoices.join(", ")}. Pick an alternative below, or change the hall.
        </div>
      )}
      <QuotationCalculator
        leads={leads}
        venues={venues}
        initial={initial}
        canUseOutsideVenue={!scope.scoped}
        separateEventFor={existingQuote ? existingQuote.quoteNumber : null}
      />
    </div>
  );
}
