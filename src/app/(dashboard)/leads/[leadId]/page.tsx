import type { Metadata } from "next";
import type { ReactNode } from "react";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { notFound } from "next/navigation";
import Link from "next/link";
import { format } from "date-fns";
import {
  PencilIcon,
  UserIcon,
  MailIcon,
  PhoneIcon,
  CalendarIcon,
  UsersIcon,
  IndianRupeeIcon,
  TagIcon,
  TrendingUpIcon,
  FileTextIcon,
  ImageIcon,
  UserPlus as UserPlusIcon,
  Megaphone as MegaphoneIcon,
  MessageSquarePlus as MessageSquarePlusIcon,
} from "lucide-react";

import { getLead } from "@/actions/lead.actions";
import { leadOwnerOptions, leadVenueOptions } from "@/lib/crm-venue-leads/pickers";
import { calculateLeadScoreWithBreakdown } from "@/lib/lead-scoring";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Progress } from "@/components/ui/progress";
import { EmptyState } from "@/components/ui/empty-state";
import {
  LEAD_STATUS_COLORS,
  LEAD_SOURCE_LABELS,
} from "@/lib/constants";
import { cn, formatINR } from "@/lib/utils";
import { MacroButton } from "@/components/shared/macro-button";
import { LeadStatusSelect } from "./_components/lead-status-select";
import { LeadTeamSelect } from "./_components/lead-team-select";
import { LeadQualitySelect } from "./_components/lead-quality-select";
import { LeadDeleteButton } from "./_components/lead-delete-button";
import { LeadQuickActions } from "./_components/lead-quick-actions";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { LeadInlineFields } from "./_components/lead-inline-fields";
import { AIScoreCard } from "./_components/ai-score-card";
import { AIEmailComposer } from "@/components/ai/ai-email-composer";
import { SmartSuggestions } from "@/components/ai/smart-suggestions";
import { CrmNotesPanel } from "@/components/crm/crm-notes-panel";
import { ScheduleTaskDialog } from "@/components/crm/schedule-task-dialog";
import { ScheduleSiteVisitDialog } from "./_components/schedule-site-visit-dialog";
import { LeadSiteVisits } from "./_components/lead-site-visits";
import { LeadCallInsights } from "@/components/crm/lead-call-insights";
import { getLeadCallInsights } from "@/actions/call.actions";
import {
  ClipboardList as ClipboardListIcon,
  Store as StoreIcon,
  UtensilsCrossed as UtensilsIcon,
  BadgeCheck as BadgeCheckIcon,
  Wallet as WalletIcon,
  Handshake as HandshakeIcon,
  Activity as ActivityIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { WorkflowStepper } from "@/app/(dashboard)/projects/_components/workflow-stepper";
import { loadLeadJourney } from "@/lib/sales/lead-journey.server";
import {
  LEAD_JOURNEY_STEPS,
  firstMissingRequirement,
  formatEventDay,
  nextLeadAction,
  planVendorsEstimate,
  type JourneyStep,
  type JourneyStepKey,
} from "@/lib/sales/lead-journey";
import type { LeadJourneyData } from "@/lib/sales/lead-journey.types";
import type { QuotePackageOption } from "@/lib/sales/quotation-calc";
import { getQuotePackageOptions } from "@/actions/quote-packages.actions";
import { listVendorCategories } from "@/actions/vendor-category.actions";
import { LeadStepSection, StepNotice } from "./_components/lead-step-section";
import { RequirementsSummary } from "./_components/requirements-summary";
import { VendorStep } from "./_components/vendor-step";
import { MenuStep } from "./_components/menu-step";
import { ApprovalStep } from "./_components/approval-step";
import { PaymentStep } from "./_components/payment-step";
import { HandoverStep } from "./_components/handover-step";
import { NextStepBar } from "./_components/next-step-bar";
import { RequirementField } from "./_components/requirement-field";

export const metadata: Metadata = { title: "Lead Details" };

// ============================================================
// Lead Detail Page
// ============================================================

interface LeadDetailPageProps {
  params: Promise<{ leadId: string }>;
}

export default async function LeadDetailPage({ params }: LeadDetailPageProps) {
  const { leadId } = await params;
  const session = await auth();
  const canSendToCallVibe = !!session?.user?.role && hasPermission(session.user.role, "leads:update");
  // Show only the controls this viewer can use: an Event Coordinator (read
  // only) used to see every button and got "Insufficient permissions".
  const role = session?.user?.role ?? "";
  const canUpdate = hasPermission(role, "leads:update");
  const canAssign = hasPermission(role, "leads:assign");
  const canDelete = hasPermission(role, "leads:delete");
  const canQuote = hasPermission(role, "quotes:create");
  const canConvert = canUpdate && hasPermission(role, "pipeline:update");
  const [result, callsResult] = await Promise.all([getLead(leadId), getLeadCallInsights(leadId)]);

  if (!result.success || !result.data) {
    notFound();
  }

  const lead = result.data;

  // Assignable users for the inline owner editor (mirrors the edit form's list).
  // (Shared list; it includes Customer Relationship Managers, who can own leads.)
  // The 8-step journey (read only: viewing never writes) and, for Steps 3-4,
  // the vendor packages offered at the lead's preferred venue load alongside.
  // A journey failure (e.g. the LeadPlan table not pushed yet) must not take
  // the lead page down: the steps then fall back to "couldn't load" notices
  // and every existing section still renders.
  const mayReadQuotes = hasPermission(role, "quotes:read");
  const [users, journeyData, packageOptions, categoryLabels, venueOptions] = await Promise.all([
    leadOwnerOptions(),
    loadLeadJourney(lead, { id: session?.user?.id ?? null, role: session?.user?.role ?? null }).catch(
      (e: unknown): LeadJourneyData | null => {
        console.error("[LEAD_JOURNEY]", leadId, e);
        return null;
      },
    ),
    mayReadQuotes
      ? getQuotePackageOptions(lead.preferredVenueId ?? null).catch((e: unknown): QuotePackageOption[] => {
          console.error("[LEAD_JOURNEY_PACKAGES]", leadId, e);
          return [];
        })
      : Promise.resolve([] as QuotePackageOption[]),
    mayReadQuotes
      ? listVendorCategories()
          .then((r) => (r.success ? Object.fromEntries(r.data.map((c) => [c.key, c.label])) : undefined))
          .catch(() => undefined)
      : Promise.resolve(undefined),
    // Step 2's inline preferred-venue editor (same list as the edit form), editors only.
    canUpdate
      ? leadVenueOptions(session?.user, lead.preferredVenueId ?? null).catch((e: unknown): { id: string; name: string }[] => {
          console.error("[LEAD_VENUE_OPTIONS]", leadId, e);
          return [];
        })
      : Promise.resolve([] as { id: string; name: string }[]),
  ]);

  const journeyFailed = !journeyData;
  const steps: JourneyStep[] =
    journeyData?.journey.steps ??
    LEAD_JOURNEY_STEPS.map((s, i) => ({
      key: s.key,
      number: i + 1,
      label: s.label,
      status: "upcoming" as const,
      done: false,
      note: "Status couldn't be loaded",
    }));
  const stepOf = (key: JourneyStepKey): JourneyStep => steps.find((s) => s.key === key) ?? steps[0];
  const legacyNote = (s: JourneyStep) => (s.legacy ? s.note ?? null : null);
  const loadFailed = (
    <StepNotice tone="warning" title="Couldn't load this step">
      Refresh the page to try again.
    </StepNotice>
  );

  // Step 5 list: getLead's quotations (as before), enriched with the
  // journey's live / superseded / tier / venue-scope view of each row.
  const quoteMeta = new Map((journeyData?.quotes ?? []).map((q) => [q.id, q]));

  // What to do next (the line under the stepper): pure, from the journey and
  // the viewer's access. Its label never carries an amount.
  const nextAction = journeyData
    ? nextLeadAction(journeyData.journey, {
        leadId: lead.id,
        access: journeyData.access,
        liveQuote: journeyData.liveQuote,
        flags: journeyData.flags,
        paymentSlotBlock: !!journeyData.payment?.slotBlock,
        slotInvoiceRaised: !!journeyData.payment?.slotBlock?.invoiceId,
        // Same rule as SlotBlockCard's "Block this slot" button.
        slotCanBlock:
          !!journeyData.payment?.slotBlock &&
          (journeyData.payment.slotBlock.advancePaid ||
            (journeyData.payment.slotBlock.mayUseReducedAdvance && journeyData.payment.slotBlock.reducedAdvancePaid)),
        slotBlocked: !!journeyData.payment?.slotBlock?.blocked,
        canCreatePaymentLink: !!journeyData.payment?.canCreatePaymentLink,
        hasCollectibleInvoice: !!journeyData.payment?.invoices.some((i) => i.collectible),
        missingRequirement: firstMissingRequirement({
          eventType: lead.eventType ?? null,
          eventDate: lead.eventDate ?? null,
          guestCount: lead.guestCount ?? null,
          slot: lead.slot ?? null,
        }),
      })
    : null;
  const doneCount = steps.filter((s) => s.done).length;

  // Step header figures (each hidden when null; all null out of venue scope
  // or without the read permission, because the loader returns null then).
  const figure = (text: ReactNode) => <span className="numeric text-body font-semibold text-foreground">{text}</span>;
  const vendorsEstimate = planVendorsEstimate(journeyData?.plan ?? null, lead.guestCount ?? null);
  const liveQuote = journeyData?.liveQuote ?? null;
  const quoteTotal = liveQuote?.inScope && liveQuote.grandTotal != null ? liveQuote.grandTotal : null;
  const inv = journeyData?.invoiceSummary ?? null;
  const payTotal = inv ? (inv.invoiced > 0 ? inv.invoiced : inv.quoteTotal) : null;
  const approvalOpen =
    liveQuote?.status === "PENDING_APPROVAL" && !!journeyData?.access.canApproveQuote && journeyData?.access.selfApprovalBlocked !== true;


  // Calculate score breakdown
  const scoreBreakdown = calculateLeadScoreWithBreakdown({
    estimatedValue: lead.estimatedValue ? Number(lead.estimatedValue) : null,
    eventDate: lead.eventDate,
    followUpDate: lead.followUpDate,
    source: lead.source,
    guestCount: lead.guestCount,
    status: lead.status,
    createdAt: lead.createdAt,
  });

  // ---- Ad attribution ----------------------------------------------------
  // A resolved MarketingCampaign name wins over the raw utm string: it is the
  // label the marketing team actually uses. The raw utm_campaign is the
  // fallback, because a lead from a campaign nobody has registered in the CRM
  // yet must still show WHICH campaign — an unmapped campaign is exactly the
  // one you most need to notice.
  const attr = lead.attribution;
  const campaignName =
    attr?.campaignRef?.name || attr?.campaign || attr?.utmCampaign || null;

  // Supporting detail, only what is actually present. Joined rather than
  // rendered as fixed rows so a lead with source but no medium does not show a
  // dangling separator.
  const adContext =
    [
      attr?.source || attr?.utmSource,
      attr?.medium || attr?.utmMedium,
      attr?.term,
      // The click id itself, not the word "Google click". When a conversion is
      // disputed, this is the value that has to be read off the screen and
      // matched against the Google Ads report; gbraid/wbraid count too, which
      // this line used to ignore even though the list and the CSV did not.
      attr?.gclid
        ? `gclid ${attr.gclid}`
        : attr?.gbraid
          ? `gbraid ${attr.gbraid}`
          : attr?.wbraid
            ? `wbraid ${attr.wbraid}`
            : null,
    ]
      .filter(Boolean)
      .join(" · ") || null;

  // Format currency in Indian format
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function formatCurrency(value: any) {
    if (!value) return "--";
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }).format(Number(value));
  }

  const scoreColor =
    scoreBreakdown.total >= 70
      ? "text-success"
      : scoreBreakdown.total >= 40
        ? "text-warning"
        : "text-destructive";

  const progressColor =
    scoreBreakdown.total >= 70
      ? "[&>div]:bg-success"
      : scoreBreakdown.total >= 40
        ? "[&>div]:bg-warning"
        : "[&>div]:bg-destructive";

  return (
    <div className="space-y-6">
      {/* Header — PageHeader owns the editorial h1 + eyebrow. The status badge
          rides the title-adjacent slot so it reads as part of the headline. */}
      <PageHeader
        icon={UserPlusIcon}
        accent="blue"
        eyebrow={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>CRM · Lead</span>
            <span className="h-3 w-px bg-border" />
            <span className="text-foreground/80 numeric normal-case tracking-normal">
              {format(new Date(lead.createdAt), "dd MMM yyyy")}
            </span>
          </div>
        }
        title={lead.title}
        morphId={`lead-title-${lead.id}`}
        help={<StatusBadge status={lead.status} colorMap={LEAD_STATUS_COLORS} />}
        description={
          lead.createdBy
            ? `Created by ${lead.createdBy.name ?? lead.createdBy.email}`
            : undefined
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <AIEmailComposer
            contactId={lead.contact.id}
            contactName={`${lead.contact.firstName} ${lead.contact.lastName}`}
            contactEmail={lead.contact.email}
          />
          <MacroButton entityType="LEAD" entityId={lead.id} />
          {canUpdate && <ScheduleTaskDialog leadId={lead.id} />}
          {canUpdate && <ScheduleSiteVisitDialog
            leadId={lead.id}
            customerName={`${lead.contact.firstName} ${lead.contact.lastName}`.trim()}
            customerPhone={lead.contact.phone ?? ""}
            customerEmail={lead.contact.email ?? ""}
            preferredVenueId={lead.preferredVenueId ?? null}
            defaultHostId={lead.assignedToId ?? null}
          />}
          <LeadQuickActions
            leadId={lead.id}
            leadTitle={lead.title}
            contactEmail={lead.contact.email}
            // Hides "Convert to Deal" for viewers who can't convert, too.
            alreadyConverted={!!lead.deal || !canConvert}
            canSendToCallVibe={canSendToCallVibe}
          />
          {/* Nine controls wrap into a five-row block on a phone, which buries
              the one action this page exists for. On mobile the primary CTA is
              pulled to the top of the wrap and stretched full-width so it's the
              obvious, thumb-reachable target; from `sm` it sits inline as before. */}
          {canQuote && (
            <Button size="sm" asChild className="order-first w-full sm:order-none sm:w-auto">
              <Link href={`/quotations/new?leadId=${lead.id}`}>
                <FileTextIcon className="mr-2 size-4" />
                Create Quotation
              </Link>
            </Button>
          )}
          {canUpdate && (
            <>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/leads/${lead.id}/edit`}>
                  <PencilIcon className="mr-2 size-4" />
                  Edit
                </Link>
              </Button>
              <LeadStatusSelect leadId={lead.id} currentStatus={lead.status} />
              <LeadTeamSelect leadId={lead.id} currentTeam={lead.salesTeam ?? null} />
              <LeadQualitySelect leadId={lead.id} currentQuality={lead.leadQuality} />
            </>
          )}
          {canDelete && <LeadDeleteButton leadId={lead.id} leadTitle={lead.title} />}
        </div>
      </PageHeader>

      {/* Follow-up, owner and area: always in view (reps change the follow-up
          many times a day), never inside a collapsed step. */}
      <Card className="gap-3 py-4">
        <CardContent className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="min-w-0 flex-1">
            <LeadInlineFields
              variant="bar"
              leadId={lead.id}
              assignedToId={lead.assignedToId ?? null}
              followUpDate={lead.followUpDate ?? null}
              area={lead.area ?? null}
              users={users}
              canEdit={canUpdate}
              canAssign={canAssign}
              viewerId={session?.user?.id ?? null}
            />
          </div>
          {canUpdate && (
            <Button size="sm" variant="ghost" asChild className="self-start lg:self-end">
              <a href="#lead-notes">
                <MessageSquarePlusIcon className="size-4" />
                Log call / note
              </a>
            </Button>
          )}
        </CardContent>
      </Card>

      {/* The lead's journey: 8 numbered steps. Never locked: every step can be
          opened; status (done / current / not started) comes from real data and
          "current" is the first step that isn't done. Click a stage to jump.
          Underneath: what to do next, with at most one button. */}
      {!journeyFailed && (
        <WorkflowStepper
          stages={steps.map((s) => ({ key: s.key, label: s.label, status: s.status, href: `#step-${s.number}` }))}
          currentIndex={journeyData.journey.currentIndex}
          doneCount={doneCount}
          sheetTitle="Lead steps"
          fillMode="done"
          className="gap-0 overflow-hidden pt-1 pb-0 sm:pt-2"
          footer={
            nextAction && (
              <NextStepBar
                action={nextAction}
                inline={
                  nextAction.focusField === "slot" && canUpdate ? (
                    <RequirementField leadId={lead.id} field="slot" value={lead.slot ?? null} compact />
                  ) : undefined
                }
              />
            )
          }
        />
      )}
      {journeyFailed && (
        <StepNotice tone="warning" title="The step tracker couldn't load">
          Lead details, requirements and quotations are shown below; refresh the page to load the other steps.
        </StepNotice>
      )}

      <div className="space-y-4">
        {/* Step 1: Lead Details (the former Lead Information + Contact cards) */}
        <LeadStepSection step={stepOf("details")} icon={<UserIcon />} defaultOpen={journeyFailed || undefined}>
          <div>
            <p className="mb-3 text-meta font-medium uppercase tracking-wide text-muted-foreground">
              Lead Information
            </p>
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="flex items-start gap-3">
              <TagIcon className="text-muted-foreground mt-0.5 size-4" />
              <div className="space-y-1">
                <p className="text-meta uppercase tracking-wide text-muted-foreground">Source</p>
                <StatusBadge
                  status={lead.source}
                  colorMap={{
                    WEBSITE: "bg-blue-100 text-blue-800 border-blue-200",
                    REFERRAL: "bg-green-100 text-green-800 border-green-200",
                    SOCIAL_MEDIA: "bg-pink-100 text-pink-800 border-pink-200",
                    WALK_IN: "bg-amber-100 text-amber-800 border-amber-200",
                    PHONE_INQUIRY: "bg-cyan-100 text-cyan-800 border-cyan-200",
                    EMAIL: "bg-indigo-100 text-indigo-800 border-indigo-200",
                    EVENT: "bg-purple-100 text-purple-800 border-purple-200",
                    PARTNER: "bg-teal-100 text-teal-800 border-teal-200",
                    ADVERTISEMENT: "bg-orange-100 text-orange-800 border-orange-200",
                    OTHER: "bg-muted text-foreground border-border",
                  }}
                  label={LEAD_SOURCE_LABELS[lead.source] ?? lead.source}
                />
              </div>
            </div>
            {/*
              The ad campaign that produced this lead.

              utm_campaign has been captured on every web/ad lead since the
              attribution layer shipped — the embed forwards it, the capture
              route parses it, LeadAttribution stores it — and nothing had
              ever rendered it. The campaign name sat in the database,
              invisible to the person on the phone.

              It earns a place next to Source rather than in a details
              drawer because the Google Ads campaigns are split by LOCATION:
              the campaign name tells the rep which venue this enquiry is
              actually about, before they dial.

              Rendered only when there is a real value. An empty "Campaign —"
              row on every walk-in and referral would be noise, and the
              absence is itself informative: no campaign means this lead did
              not come from a click.
            */}
            {campaignName && (
              <div className="flex items-start gap-3">
                <MegaphoneIcon className="text-muted-foreground mt-0.5 size-4" />
                <div className="min-w-0 space-y-1">
                  <p className="text-meta uppercase tracking-wide text-muted-foreground">
                    Campaign
                  </p>
                  <p className="text-sm font-medium break-words">{campaignName}</p>
                  {adContext && (
                    <p className="text-detail text-muted-foreground break-words">
                      {adContext}
                    </p>
                  )}
                </div>
              </div>
            )}
            {lead.eventType && (
              <div className="flex items-start gap-3">
                <CalendarIcon className="text-muted-foreground mt-0.5 size-4" />
                <div className="space-y-1">
                  <p className="text-meta uppercase tracking-wide text-muted-foreground">Event Type</p>
                  <p className="text-sm font-medium">{lead.eventType}</p>
                </div>
              </div>
            )}
            {lead.eventDate && (
              <div className="flex items-start gap-3">
                <CalendarIcon className="text-muted-foreground mt-0.5 size-4" />
                <div className="space-y-1">
                  <p className="text-meta uppercase tracking-wide text-muted-foreground">Event Date</p>
                  <p className="numeric text-sm font-medium">
                    {formatEventDay(lead.eventDate)}
                  </p>
                </div>
              </div>
            )}
            {lead.guestCount && (
              <div className="flex items-start gap-3">
                <UsersIcon className="text-muted-foreground mt-0.5 size-4" />
                <div className="space-y-1">
                  <p className="text-meta uppercase tracking-wide text-muted-foreground">Guest Count</p>
                  <p className="numeric text-sm font-medium">
                    {lead.guestCount.toLocaleString("en-IN")}
                  </p>
                  {/* The band the customer picked on the ad form ("800–1,200"):
                      the count above is only its lower bound. */}
                  {lead.guestBand && (
                    <p className="text-meta text-muted-foreground">
                      Answered: {lead.guestBand.replace(/_+/g, " ")}
                    </p>
                  )}
                </div>
              </div>
            )}
            {lead.estimatedValue && (
              <div className="flex items-start gap-3">
                <IndianRupeeIcon className="text-muted-foreground mt-0.5 size-4" />
                <div className="space-y-1">
                  <p className="text-meta uppercase tracking-wide text-muted-foreground">
                    Estimated Value
                  </p>
                  <p className="numeric text-sm font-semibold">
                    {formatCurrency(lead.estimatedValue)}
                  </p>
                </div>
              </div>
            )}
          </div>
          {/* Owner, area and the next follow-up are edited in the strip above the steps. */}

          {lead.description && (
            <>
              <Separator className="my-4" />
              <div className="min-w-0">
                <p className="mb-2 text-meta uppercase tracking-wide text-muted-foreground">Description</p>
                <p className="whitespace-pre-wrap text-body leading-relaxed text-muted-foreground break-words break-all">
                  {lead.description}
                </p>
              </div>
            </>
          )}
          </div>

          {/* Contact Info */}
          <div className="rounded-xl border p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-meta font-medium uppercase tracking-wide text-muted-foreground">Contact</p>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/contacts/${lead.contact.id}`}>
                  View Contact
                </Link>
              </Button>
            </div>
            <div className="flex items-start gap-4">
              <div className="bg-muted flex size-10 shrink-0 items-center justify-center rounded-full">
                <UserIcon className="size-5" />
              </div>
              {/* min-w-0 + break-all: a long address (e.g. a 40-char company
                  email) otherwise pushes the whole card past the viewport. */}
              <div className="min-w-0 space-y-1.5">
                <p className="text-copy font-semibold tracking-[-0.01em]">
                  {lead.contact.firstName} {lead.contact.lastName}
                </p>
                {lead.contact.email && (
                  <div className="flex items-center gap-2">
                    <MailIcon className="text-muted-foreground size-3.5 shrink-0" />
                    <span className="min-w-0 break-all text-body text-muted-foreground">
                      {lead.contact.email}
                    </span>
                  </div>
                )}
                {lead.contact.phone && (
                  <div className="flex items-center gap-2">
                    <PhoneIcon className="text-muted-foreground size-3.5" />
                    <span className="numeric text-body text-muted-foreground">
                      {lead.contact.phone}
                    </span>
                  </div>
                )}
                {lead.contact.company && (
                  <p className="text-body text-muted-foreground">
                    {lead.contact.designation
                      ? `${lead.contact.designation} at `
                      : ""}
                    {lead.contact.company}
                  </p>
                )}
              </div>
            </div>
          </div>
        </LeadStepSection>

        {/* Step 2: Requirements */}
        <LeadStepSection step={stepOf("requirements")} icon={<ClipboardListIcon />} defaultOpen={journeyFailed || undefined}>
          <RequirementsSummary
            eventType={lead.eventType ?? null}
            eventDate={lead.eventDate ?? null}
            slot={lead.slot ?? null}
            guestCount={lead.guestCount ?? null}
            guestBand={lead.guestBand ?? null}
            vegNonVeg={lead.vegNonVeg ?? null}
            perPlateBudget={lead.perPlateBudget ?? null}
            preferredVenueName={lead.preferredVenue?.name ?? null}
            area={lead.area ?? null}
            estimatedValue={lead.estimatedValue ?? null}
            editHref={canUpdate ? `/leads/${lead.id}/edit` : null}
            leadId={lead.id}
            canEdit={canUpdate}
            venues={venueOptions}
            preferredVenueId={lead.preferredVenueId ?? null}
            hasPlanPackages={!!journeyData?.plan?.vendors.length}
          />
        </LeadStepSection>

        {/* Step 3: Vendor Selection (catering lives in Step 4) */}
        <LeadStepSection
          step={stepOf("vendors")}
          icon={<StoreIcon />}
          meta={vendorsEstimate != null ? figure(`≈ ${formatINR(vendorsEstimate)} est.`) : null}
        >
          {journeyData ? (
            <VendorStep
              leadId={lead.id}
              options={packageOptions}
              plan={journeyData.plan}
              guestCount={lead.guestCount ?? null}
              canRead={journeyData.access.canReadQuotes}
              canSave={journeyData.access.canSaveChoices}
              legacyNote={legacyNote(stepOf("vendors"))}
              venueName={lead.preferredVenue?.name ?? null}
              categoryLabels={categoryLabels}
            />
          ) : (
            loadFailed
          )}
        </LeadStepSection>

        {/* Step 4: Menu Selection */}
        <LeadStepSection step={stepOf("menu")} icon={<UtensilsIcon />}>
          {journeyData ? (
            <MenuStep
              leadId={lead.id}
              options={packageOptions}
              plan={journeyData.plan}
              cateringPackage={journeyData.cateringPackage}
              guestCount={lead.guestCount ?? null}
              vegNonVeg={lead.vegNonVeg ?? null}
              canRead={journeyData.access.canReadQuotes}
              canSave={journeyData.access.canSaveChoices}
              legacyNote={legacyNote(stepOf("menu"))}
            />
          ) : (
            loadFailed
          )}
        </LeadStepSection>

        {/* Step 5: Quotation Creation (the former Quotations card) */}
        <LeadStepSection
          step={stepOf("quotation")}
          icon={<FileTextIcon />}
          defaultOpen={journeyFailed || undefined}
          meta={quoteTotal != null ? figure(formatINR(quoteTotal)) : null}
        >
          {canQuote && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-body text-muted-foreground">
                {journeyData?.flags.hasPlan
                  ? "The builder opens with the vendors and menu saved in Steps 3–4."
                  : "The customer and event details are pre-filled in the builder."}
              </p>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/quotations/new?leadId=${lead.id}`}>
                  <FileTextIcon className="mr-2 size-4" />
                  {journeyData?.flags.hasPlan ? "Create quotation from your choices" : "New Quotation"}
                </Link>
              </Button>
            </div>
          )}
          {lead.salesQuotations && lead.salesQuotations.length > 0 ? (
            <div className="divide-y">
              {lead.salesQuotations.map((q) => {
                const meta = quoteMeta.get(q.id);
                // A CRM may see quotations raised at other venues on this lead:
                // listed, but with no link and no amount.
                const inScope = meta?.inScope ?? true;
                const isLive = meta?.isLive ?? false;
                const superseded = meta?.superseded ?? !!q.supersededById;
                const rowClass = cn(
                  "-mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-3 transition-colors",
                  inScope && "hover:bg-muted/50",
                  isLive && "bg-primary/5 ring-1 ring-inset ring-primary/20",
                  superseded && "opacity-70",
                );
                const rowBody = (
                  <>
                    <div className="min-w-0">
                      <p className="numeric truncate text-sm font-medium">
                        {q.quoteNumber}
                        {q.version > 1 && (
                          <span className="text-muted-foreground font-normal">
                            {" "}
                            · v{q.version}
                          </span>
                        )}
                      </p>
                      <p className="text-body text-muted-foreground numeric">
                        {format(new Date(q.createdAt), "dd MMM yyyy")}
                      </p>
                      {(isLive || superseded || meta?.tierLabel || !inScope) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {isLive && (
                            <Badge variant="outline" className="border-primary/20 bg-primary/10 font-medium text-primary">
                              Live quotation
                            </Badge>
                          )}
                          {superseded && (
                            <Badge variant="outline" className="font-medium text-muted-foreground">
                              Older version
                            </Badge>
                          )}
                          {meta?.tierLabel && (
                            <Badge variant="outline" className="font-medium text-muted-foreground">
                              {meta.isTierSibling && !isLive ? `Other option · ${meta.tierLabel}` : meta.tierLabel}
                            </Badge>
                          )}
                          {!inScope && (
                            <Badge variant="outline" className="font-medium text-muted-foreground">
                              Another venue
                            </Badge>
                          )}
                        </div>
                      )}
                    </div>
                    {/* shrink-0 so the money is never squeezed; stacked over
                        the status pill on a phone where a row of both plus
                        the quote number does not fit. */}
                    <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                      {inScope && (
                        <span className="numeric text-sm font-semibold">
                          {formatCurrency(q.grandTotal)}
                        </span>
                      )}
                      <StatusBadge
                        status={q.status}
                        colorMap={{
                          DRAFT: "bg-muted text-foreground border-border",
                          PENDING_APPROVAL: "bg-amber-100 text-amber-800 border-amber-200",
                          APPROVED: "bg-green-100 text-green-800 border-green-200",
                          SENT: "bg-blue-100 text-blue-800 border-blue-200",
                          REJECTED: "bg-red-100 text-red-800 border-red-200",
                          CONVERTED: "bg-violet-100 text-violet-800 border-violet-200",
                        }}
                      />
                    </div>
                  </>
                );
                return inScope ? (
                  <Link key={q.id} href={`/quotations/${q.id}`} className={rowClass}>
                    {rowBody}
                  </Link>
                ) : (
                  <div key={q.id} className={rowClass}>
                    {rowBody}
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState
              className="py-10"
              icon={<FileTextIcon />}
              title="No quotations yet"
              description="Once you've collected the event details, build one with the calculator — the customer and event info will be pre-filled."
            />
          )}
        </LeadStepSection>

        {/* Step 6: Approval */}
        <LeadStepSection step={stepOf("approval")} icon={<BadgeCheckIcon />} defaultOpen={approvalOpen || undefined}>
          {journeyData ? (
            <ApprovalStep
              liveQuote={journeyData.liveQuote}
              canRead={journeyData.access.canReadQuotes}
              canSubmit={journeyData.access.canCreateQuote}
              canApprove={journeyData.access.canApproveQuote}
              selfApprovalBlocked={journeyData.access.selfApprovalBlocked}
              outOfScope={journeyData.flags.quoteOutOfScope}
              amount={journeyData.liveQuote?.grandTotal ?? null}
            />
          ) : (
            loadFailed
          )}
        </LeadStepSection>

        {/* Step 7: Payment */}
        <LeadStepSection
          step={stepOf("payment")}
          icon={<WalletIcon />}
          meta={
            inv && payTotal != null
              ? figure(
                  <>
                    {formatINR(inv.paid)} <span className="font-normal text-muted-foreground">of</span> {formatINR(payTotal)}
                  </>,
                )
              : null
          }
        >
          {journeyData ? (
            <PaymentStep
              payment={journeyData.payment}
              invoiceSummary={journeyData.invoiceSummary}
              liveQuote={journeyData.liveQuote}
              booking={journeyData.booking}
              access={journeyData.access}
              flags={journeyData.flags}
            />
          ) : (
            loadFailed
          )}
        </LeadStepSection>

        {/* Step 8: Handover to Events Team */}
        <LeadStepSection step={stepOf("handover")} icon={<HandshakeIcon />}>
          {journeyData ? (
            <HandoverStep
              handover={journeyData.handover}
              booking={journeyData.booking}
              canReadBookings={journeyData.access.canReadBookings}
              bookingOutOfScope={journeyData.flags.bookingOutOfScope}
            />
          ) : (
            loadFailed
          )}
        </LeadStepSection>
      </div>

      {/* Activity & insights: everything that isn't a step, unchanged. */}
      <section aria-labelledby="lead-activity-heading" className="space-y-4">
        <h2
          id="lead-activity-heading"
          className="flex items-center gap-2 text-copy font-semibold tracking-[-0.01em]"
        >
          <ActivityIcon className="size-4 text-muted-foreground" />
          Activity &amp; insights
        </h2>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            {/* Every call with this lead and what the AI took from it — the
                Engagement call log, but for this one lead. */}
            <LeadCallInsights
              data={callsResult.success ? callsResult.data : null}
              error={callsResult.success ? undefined : callsResult.error}
            />

            {/* Notes & call log — editable, multiple entries per user.
                "Log call / note" at the top of the page jumps here. */}
            <div id="lead-notes" className="scroll-mt-24">
              <CrmNotesPanel leadId={lead.id} canWrite={canUpdate} />
            </div>

            {/* Site visits / tastings booked for this lead */}
            <LeadSiteVisits leadId={lead.id} />

            {/* Images */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ImageIcon className="size-4" />
                  Images
                </CardTitle>
              </CardHeader>
              <CardContent>
                {lead.images && lead.images.length > 0 ? (
                  <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                    {lead.images.map((src: string, idx: number) => (
                      <a
                        key={idx}
                        href={src}
                        target="_blank"
                        rel="noreferrer"
                        className="group relative aspect-square overflow-hidden rounded-xl border bg-muted shadow-card transition-shadow hover:shadow-card-hover"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={src}
                          alt={`Lead image ${idx + 1}`}
                          className="size-full object-cover transition-transform group-hover:scale-105"
                        />
                      </a>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed">
                    <EmptyState
                      className="py-10"
                      icon={<ImageIcon />}
                      title="No images yet"
                      description="Add reference photos when creating or editing the lead."
                    />
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Deal Info (if converted) */}
            {lead.deal && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Converted Deal</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="truncate text-copy font-semibold tracking-[-0.01em]">{lead.deal.title}</p>
                      <p className="text-body text-muted-foreground">
                        {lead.deal.stage.name} ·{" "}
                        <span className="numeric">{lead.deal.probability}%</span> probability
                      </p>
                    </div>
                    <p className="numeric shrink-0 text-lg font-semibold tracking-[-0.02em]">
                      {formatCurrency(lead.deal.value)}
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          {/* Right Column - Score */}
          <div className="space-y-6">
            {/* AI Score Card */}
            <AIScoreCard
              leadId={lead.id}
              aiScore={lead.aiScore ?? null}
              aiScoreReason={lead.aiScoreReason ?? null}
              aiScoredAt={lead.aiScoredAt ?? null}
            />

            {/* Smart Suggestions */}
            <SmartSuggestions entityType="lead" entityId={lead.id} />

            {/* Score Card */}
            <Card>
              <CardHeader>
                <CardTitle className="flex flex-col gap-0.5 text-base">
                  <span className="flex items-center gap-2">
                    <TrendingUpIcon className="size-4" />
                    Lead Score
                  </span>
                  <span className="text-muted-foreground text-xs font-normal">
                    Authoritative — used for prioritisation &amp; sorting
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-2">
                  <span className={cn("numeric text-4xl font-bold tracking-[-0.03em]", scoreColor)}>
                    {scoreBreakdown.total}
                  </span>
                  <span className="numeric text-sm text-muted-foreground">/ 100</span>
                </div>
                <Progress
                  value={scoreBreakdown.total}
                  className={cn("mt-3 h-2", progressColor)}
                />

                <Separator className="my-4" />

                <div className="space-y-2">
                  <p className="text-meta font-medium uppercase tracking-wide text-muted-foreground">
                    Score Breakdown
                  </p>
                  {scoreBreakdown.factors.map((factor, index) => (
                    <div
                      key={index}
                      className="flex items-center justify-between text-sm"
                    >
                      <span
                        className={cn(
                          factor.applied
                            ? "text-foreground"
                            : "text-muted-foreground line-through"
                        )}
                      >
                        {factor.label}
                      </span>
                      <span
                        className={cn(
                          "numeric font-medium",
                          factor.applied
                            ? factor.points > 0
                              ? "text-success"
                              : "text-destructive"
                            : "text-muted-foreground"
                        )}
                      >
                        {factor.applied
                          ? factor.points > 0
                            ? `+${factor.points}`
                            : factor.points
                          : "--"}
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Quick Info */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Timeline</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Created</span>
                    <span className="numeric">{format(new Date(lead.createdAt), "dd MMM yyyy")}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Last Updated</span>
                    <span className="numeric">{format(new Date(lead.updatedAt), "dd MMM yyyy")}</span>
                  </div>
                  {lead.followUpDate && (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">Follow-up</span>
                      <span className="numeric">{formatFollowUp(lead.followUpDate)}</span>
                    </div>
                  )}
                  {lead.eventDate && (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">Event Date</span>
                      <span className="numeric">
                        {formatEventDay(lead.eventDate)}
                      </span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>
    </div>
  );
}
