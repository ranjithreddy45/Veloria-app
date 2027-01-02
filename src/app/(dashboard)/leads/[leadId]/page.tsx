import type { Metadata } from "next";
import type { ReactNode } from "react";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { notFound } from "next/navigation";
import Link from "next/link";
import { format } from "date-fns";
import {
  UserIcon,
  MailIcon,
  PhoneIcon,
  CalendarIcon,
  UsersIcon,
  IndianRupeeIcon,
  TagIcon,
  FileTextIcon,
  ImageIcon,
  Megaphone as MegaphoneIcon,
  MessageSquarePlus as MessageSquarePlusIcon,
  PartyPopper as PartyPopperIcon,
  Clock as ClockIcon,
  CalendarPlus as CalendarPlusIcon,
  type LucideIcon,
} from "lucide-react";

import { getLead } from "@/actions/lead.actions";
import { leadOwnerOptions, leadVenueOptions } from "@/lib/crm-venue-leads/pickers";
import { calculateLeadScoreWithBreakdown } from "@/lib/lead-scoring";
import { RemoveQuotationButton } from "@/components/sales/remove-quotation-button";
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
import { EmptyState } from "@/components/ui/empty-state";
import {
  LEAD_STATUS_COLORS,
  LEAD_SOURCE_LABELS,
} from "@/lib/constants";
import { cn, formatINR } from "@/lib/utils";
import { LeadStatusSelect } from "./_components/lead-status-select";
import { LeadTeamSelect } from "./_components/lead-team-select";
import { LeadQualitySelect } from "./_components/lead-quality-select";
import { findBlockingQuote } from "@/lib/sales/quote-duplicates";
import { LeadQuickActions } from "./_components/lead-quick-actions";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { LeadInlineFields } from "./_components/lead-inline-fields";
import { AIScoreCard } from "./_components/ai-score-card";
import { SmartSuggestions } from "@/components/ai/smart-suggestions";
import { CrmNotesPanel } from "@/components/crm/crm-notes-panel";
import { LeadTimelineCard } from "./_components/lead-timeline-card";
import { loadLeadTimeline } from "@/lib/crm/lead-timeline.server";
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
import { WonUnpaidCard } from "./_components/won-unpaid-card";
import { ClosingDay } from "./_components/closing-day";
import { closedDays } from "@/lib/crm/closed-days.server";
import { unpaidOnLead } from "@/lib/sales-ops/status-gate.server";
import { CallerTypeCard } from "./_components/caller-type-card";
import { WaitingCustomerCard } from "./_components/waiting-customer-card";
import { openWaitFor } from "@/lib/front-desk/waiting.server";
import { NotCustomerNotice } from "./_components/not-customer-notice";
import { getNotCustomer } from "@/actions/caller-type.actions";
import { callerUnknown } from "@/lib/crm/caller-type";
import { planCallerWelcome } from "@/lib/crm/caller-welcome";
import { LeadScoreCard } from "./_components/lead-score-card";
import { CompactEmpty } from "./_components/compact-empty";
import { leadDisplay } from "../_components/lead-display-title";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { areaLabel } from "@/lib/crm/areas";
import { effectiveDue } from "@/lib/crm/follow-up-time";
import { istWallClock } from "@/lib/india-time";
import { deskMoney, deskOverdue, deskQueuePlace, deskTabFrom } from "@/lib/crm/lead-desk";
import { myDueFollowUps } from "@/lib/crm/lead-desk.server";
import { leadViewer } from "@/lib/crm/lead-viewer";
import { salesTeamLabel } from "@/lib/crm/sales-team";
import { BOOKING_ADVANCE_PCT } from "@/lib/sales/quotation-calc";
import { LeadDesk } from "./_components/desk/lead-desk";
import { LOOK_BUTTON, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { LOOK_CARDS_INSIDE, LOOK_CARD_TITLE_IN_CARD } from "@/app/(dashboard)/quotations/_components/look-cards";

export const metadata: Metadata = { title: "Lead Details" };

// ============================================================
// Lead Detail Page
// ============================================================

interface LeadDetailPageProps {
  params: Promise<{ leadId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export default async function LeadDetailPage({ params, searchParams }: LeadDetailPageProps) {
  const { leadId } = await params;
  const session = await auth();
  const role = session?.user?.role ?? "";
  const [result, callsResult, timeline] = await Promise.all([
    getLead(leadId),
    getLeadCallInsights(leadId),
    // Shown only past getLead's own access check below.
    loadLeadTimeline(leadId, { quotes: hasPermission(role, "quotes:read") }).catch((e: unknown) => {
      console.error("[LEAD_TIMELINE]", leadId, e);
      return null;
    }),
  ]);

  if (!result.success || !result.data) {
    // Marked vendor / staff / other: say so, with Undo, instead of "not found".
    const marked = await getNotCustomer(leadId);
    if (marked) return <NotCustomerNotice row={marked} canUndo={hasPermission(role, "leads:update")} />;
    notFound();
  }

  const lead = result.data;

  // Show only the controls this viewer can use: an Event Coordinator (read
  // only) used to see every button and got "Insufficient permissions". Everyone
  // sees every lead, but changes only their own (a manager: any).
  const can = (permission: string) => result.mayChange && hasPermission(role, permission);
  const canUpdate = can("leads:update");
  const canAssign = can("leads:assign");
  const canDelete = can("leads:delete");
  const canQuote = can("quotes:create");
  const canConvert = canUpdate && can("pipeline:update");

  // Assignable users for the inline owner editor (mirrors the edit form's list).
  // (Shared list; it includes Customer Relationship Managers, who can own leads.)
  // The 8-step journey (read only: viewing never writes) and, for Steps 3-4,
  // the vendor packages offered at the lead's preferred venue load alongside.
  // A journey failure (e.g. the LeadPlan table not pushed yet) must not take
  // the lead page down: the steps then fall back to "couldn't load" notices
  // and every existing section still renders.
  const mayReadQuotes = hasPermission(role, "quotes:read");
  const canRemoveQuotes = hasPermission(role, "quotes:delete");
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
        slotOutsideVenue: !!journeyData.payment?.slotBlock?.outsideVenueName,
        slotCanBlock:
          !!journeyData.payment?.slotBlock &&
          !journeyData.payment.slotBlock.outsideVenueName &&
          (journeyData.payment.slotBlock.advancePaid ||
            (journeyData.payment.slotBlock.mayUseReducedAdvance && journeyData.payment.slotBlock.reducedAdvancePaid)),
        slotBlocked: !!journeyData.payment?.slotBlock?.blocked,
        canCreatePaymentLink: !!journeyData.payment?.canCreatePaymentLink,
        hasCollectibleInvoice: !!journeyData.payment?.invoices.some((i) => i.collectible),
        // A LOST lead gets a closed-state line instead of "Next: …".
        leadStatus: lead.status,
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
  // One live quotation per lead (lib/sales/quote-duplicates.ts): the create
  // buttons open it instead.
  const existingQuote = findBlockingQuote(lead.salesQuotations ?? []);
  // A venue-scoped viewer (CRM) may not be able to open it.
  const existingQuoteVisible = !!existingQuote && (quoteMeta.get(existingQuote.id)?.inScope ?? true);
  // Sales Head: a genuinely separate event (engagement + wedding) may get its own quote.
  const separateEventHref =
    existingQuote && hasPermission(role, "quotes:approve") ? `/quotations/new?leadId=${lead.id}&separateEvent=1` : null;
  const quoteTotal = liveQuote?.inScope && liveQuote.grandTotal != null ? liveQuote.grandTotal : null;
  const inv = journeyData?.invoiceSummary ?? null;
  const payTotal = inv ? (inv.invoiced > 0 ? inv.invoiced : inv.quoteTotal) : null;
  const approvalOpen =
    liveQuote?.status === "PENDING_APPROVAL" && !!journeyData?.access.canApproveQuote && journeyData?.access.selfApprovalBlocked !== true;


  // "Who was this call?": only on a call lead nobody has identified, and only
  // for someone who may answer. A deal or a quotation already says "customer".
  const callerWelcome =
    canUpdate && callerUnknown(lead) && !lead.deal && (lead.salesQuotations ?? []).length === 0
      ? await planCallerWelcome({ source: lead.source, contactId: lead.contactId, createdAt: new Date(lead.createdAt) })
          .then((p) => (p.send ? { send: true as const } : p))
          .catch(() => ({ send: false as const, reason: "the welcome could not be checked" }))
      : null;

  // They asked the WhatsApp AI agent for a person and nobody has answered yet.
  const waiting = await openWaitFor(lead.id, lead.contactId).catch(() => null);
  // Won, and no payment recorded (null unless sales accountability is on).
  const unpaid = await unpaidOnLead(lead.id, lead.status).catch(() => null);
  const closed = lead.status === "WON" ? ((await closedDays([lead.id])).get(lead.id) ?? null) : null;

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

  // One line of key facts under the title, only what is set (an empty fact
  // would just be noise). All of it is also in Steps 1-2 / Timeline below.
  const contactName = `${lead.contact.firstName} ${lead.contact.lastName}`.trim();
  // Same name the Leads list shows ("google_ads Lead — Ashitha K" reads as
  // "Ashitha K"; the channel is the Source key fact). Display only.
  const titleDisplay = leadDisplay({ title: lead.title, contactName });
  const eventDay = formatEventDay(lead.eventDate ?? null);
  // A lead that came in by itself is saved under an admin's name, who did not enter it.
  const createdBy = lead.createdBy && !lead.attribution ? lead.createdBy.name ?? lead.createdBy.email : null;
  const keyFacts: { key: string; icon: LucideIcon; text: string; strong?: boolean; numeric?: boolean }[] = [];
  if (lead.eventType) keyFacts.push({ key: "type", icon: PartyPopperIcon, text: lead.eventType, strong: true });
  if (eventDay) keyFacts.push({ key: "date", icon: CalendarIcon, text: eventDay, strong: true, numeric: true });
  if (lead.guestCount) {
    keyFacts.push({
      key: "guests",
      icon: UsersIcon,
      text: `${lead.guestCount.toLocaleString("en-IN")} guests`,
      strong: true,
      numeric: true,
    });
  }
  if (lead.slot) keyFacts.push({ key: "slot", icon: ClockIcon, text: lead.slot, strong: true });
  if (lead.source) keyFacts.push({ key: "source", icon: TagIcon, text: LEAD_SOURCE_LABELS[lead.source] ?? lead.source });
  keyFacts.push({
    key: "created",
    icon: CalendarPlusIcon,
    text: `Created ${format(istWallClock(lead.createdAt), "dd MMM yyyy")}${createdBy ? ` by ${createdBy}` : ""}`,
  });

  // ---- The page's sections, each built once. The long page and the sales desk
  // (the lead_desk switch) place the same pieces; neither changes what a piece does.

  const statusControl =
              canUpdate ? (
                <LeadStatusSelect
                  leadId={lead.id}
                  currentStatus={lead.status}
                  followUpDate={lead.followUpDate ?? null}
                  who={titleDisplay.primary}
                  variant="chip"
                />
              ) : (
                <StatusBadge status={lead.status} colorMap={LEAD_STATUS_COLORS} />
              );

  const closingDay =
    lead.status === "WON" ? (
              <ClosingDay
                leadId={lead.id}
                at={closed?.at.toISOString() ?? null}
                from={closed?.from ?? null}
                // Once money is recorded it decides the day; a manager may still overrule it.
                canChange={canUpdate && (closed?.from !== "payment" || hasPermission(role, "leads:assign"))}
              />
    ) : null;

  // `look` = the app's page look (40px buttons); the sales desk keeps its own row.
  const quickActionsFor = (look: boolean) => (
    <>
        <LeadQuickActions
          look={look}
          leadId={lead.id}
          leadTitle={lead.title}
          contact={{
            id: lead.contact.id,
            name: contactName,
            email: lead.contact.email ?? null,
            phone: lead.contact.phone ?? null,
          }}
          preferredVenueId={lead.preferredVenueId ?? null}
          assignedToId={lead.assignedToId ?? null}
          canQuote={canQuote}
          existingQuote={
            existingQuote
              ? { id: existingQuote.id, quoteNumber: existingQuote.quoteNumber, visible: existingQuoteVisible }
              : null
          }
          canUpdate={canUpdate}
          canSendToCallVibe={canUpdate}
          // Hidden for viewers who can't convert, and once a deal exists.
          canConvert={canConvert && !lead.deal}
          canDelete={canDelete}
        />
    </>
  );
  const quickActions = quickActionsFor(false);

  const notices = (
    <>
      {!result.mayChange && hasPermission(role, "leads:update") && (
        <p className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-body text-muted-foreground" role="note">
          {lead.assignedTo?.name
            ? `This is ${lead.assignedTo.name}'s lead. You can read it; only they or a manager can change it.`
            : "Nobody owns this lead yet. You can read it; a manager can assign it to you."}
        </p>
      )}

      {waiting && (
        <WaitingCustomerCard leadId={lead.id} since={formatFollowUp(waiting.since)} reason={waiting.reason} canAnswer={canUpdate} />
      )}

      {unpaid && <WonUnpaidCard leadId={lead.id} unpaid={unpaid} canAnswer={canUpdate} />}

      {/* A call nobody has identified yet: ask before anything is sent. */}
      {callerWelcome && <CallerTypeCard leadId={lead.id} welcome={callerWelcome} />}
    </>
  );

  const propertiesCard = (
    <>
      {/* Follow-up, owner and area: always in view (reps change the follow-up
          many times a day), never inside a collapsed step. Sales team and ad
          quality (properties, not actions) sit on the row under them, editors
          only, exactly as gated before. */}
      <Card className="gap-3 py-4">
        <CardContent className="space-y-3">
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
          {canUpdate && (
            <div className="grid gap-3 border-t pt-3 sm:grid-cols-3">
              <LeadTeamSelect leadId={lead.id} currentTeam={lead.salesTeam ?? null} />
              <LeadQualitySelect leadId={lead.id} currentQuality={lead.leadQuality} />
              <div className="flex items-end sm:justify-end">
                <a href="#lead-notes" className={`${LOOK_BUTTON} pointer-coarse:min-h-11`}>
                  <MessageSquarePlusIcon className="size-4 text-primary" aria-hidden />
                  Log call / note
                </a>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );

  const stepper = (
    <>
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
            // Nothing to do next on a lead that isn't theirs.
            nextAction && result.mayChange && (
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
    </>
  );

  const leadInfo = (
    <>
          <div>
            <p className="mb-3 text-[12px] font-semibold text-muted-foreground">
              Lead information
            </p>
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="flex items-start gap-3">
              <TagIcon className="text-muted-foreground mt-0.5 size-4" />
              <div className="space-y-1">
                <p className="text-[12px] font-semibold text-muted-foreground">Source</p>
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
                  <p className="text-[12px] font-semibold text-muted-foreground">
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
                  <p className="text-[12px] font-semibold text-muted-foreground">Event type</p>
                  <p className="text-sm font-medium">{lead.eventType}</p>
                </div>
              </div>
            )}
            {lead.eventDate && (
              <div className="flex items-start gap-3">
                <CalendarIcon className="text-muted-foreground mt-0.5 size-4" />
                <div className="space-y-1">
                  <p className="text-[12px] font-semibold text-muted-foreground">Event date</p>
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
                  <p className="text-[12px] font-semibold text-muted-foreground">Guest count</p>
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
                  <p className="text-[12px] font-semibold text-muted-foreground">
                    Estimated value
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
                <p className="mb-2 text-[12px] font-semibold text-muted-foreground">Description</p>
                <p className="whitespace-pre-wrap text-body leading-relaxed text-muted-foreground break-words break-all">
                  {lead.description}
                </p>
              </div>
            </>
          )}
          </div>
    </>
  );

  const contactCard = (
    <>
          {/* Contact Info */}
          <div className="rounded-xl border p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-[12px] font-semibold text-muted-foreground">Contact</p>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/contacts/${lead.contact.id}`}>
                  View contact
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
    </>
  );

  const stepCards = (
    <>
        {/* Step 1: Lead Details (the former Lead Information + Contact cards) */}
        <LeadStepSection step={stepOf("details")} icon={<UserIcon />} defaultOpen={journeyFailed || undefined}>
          {leadInfo}
          {contactCard}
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
              canSave={canUpdate && journeyData.access.canSaveChoices}
              legacyNote={legacyNote(stepOf("vendors"))}
              venueName={lead.preferredVenue?.name ?? null}
              categoryLabels={categoryLabels}
            />
          ) : (
            loadFailed
          )}
        </LeadStepSection>

        {/* Step 4: Food Package */}
        <LeadStepSection step={stepOf("menu")} icon={<UtensilsIcon />}>
          {journeyData ? (
            <MenuStep
              leadId={lead.id}
              options={packageOptions}
              plan={journeyData.plan}
              cateringPackage={journeyData.cateringPackage}
              categoryLabels={categoryLabels}
              guestCount={lead.guestCount ?? null}
              vegNonVeg={lead.vegNonVeg ?? null}
              canRead={journeyData.access.canReadQuotes}
              canSave={canUpdate && journeyData.access.canSaveChoices}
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
                {existingQuote
                  ? existingQuoteVisible
                    ? `This lead has quotation ${existingQuote.quoteNumber}. Change it there rather than creating a second one.`
                    : `This lead's quotation ${existingQuote.quoteNumber} is handled at another venue. Ask the Sales Head to change it.`
                  : journeyData?.flags.hasPlan
                    ? "The builder opens with the vendors and menu saved in Steps 3–4."
                    : "The customer and event details are pre-filled in the builder."}
              </p>
              <div className="flex flex-wrap gap-2">
                {separateEventHref && (
                  <Button size="sm" variant="ghost" asChild>
                    <Link href={separateEventHref}>Separate event…</Link>
                  </Button>
                )}
                {existingQuote ? (
                  existingQuoteVisible && (
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/quotations/${existingQuote.id}`}>
                        <FileTextIcon className="mr-2 size-4" />
                        Open {existingQuote.quoteNumber}
                      </Link>
                    </Button>
                  )
                ) : (
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/quotations/new?leadId=${lead.id}`}>
                      <FileTextIcon className="mr-2 size-4" />
                      {journeyData?.flags.hasPlan ? "Create quotation from your choices" : "New quotation"}
                    </Link>
                  </Button>
                )}
              </div>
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
                        {format(istWallClock(q.createdAt), "dd MMM yyyy")}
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
                  <div key={q.id} className="flex items-center gap-2">
                    <Link href={`/quotations/${q.id}`} className={cn(rowClass, "min-w-0 flex-1")}>
                      {rowBody}
                    </Link>
                    {canRemoveQuotes && <RemoveQuotationButton id={q.id} quoteNumber={q.quoteNumber} compact />}
                  </div>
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
    </>
  );

  const callsCard = (
    <>
            {/* Every call with this lead and what the AI took from it — the
                Engagement call log, but for this one lead. */}
            <LeadCallInsights
              data={callsResult.success ? callsResult.data : null}
              error={callsResult.success ? undefined : callsResult.error}
            />
    </>
  );

  const notesCard = (
    <>
            {/* Notes & call log, multiple entries per user; kept as written.
                "Log call / note" at the top of the page jumps here. */}
            <div id="lead-notes" className="scroll-mt-24">
              <CrmNotesPanel leadId={lead.id} canWrite={canUpdate} />
            </div>
    </>
  );

  const timelineCard = (
    <>
            <LeadTimelineCard events={timeline} />
    </>
  );

  const visitsCard = (
    <>
            {/* Site visits / tastings booked for this lead */}
            <LeadSiteVisits leadId={lead.id} />
    </>
  );

  const imagesCard = (
    <>
            {/* Images (a short card with a one-row empty state when there are none) */}
            <Card className={lead.images && lead.images.length > 0 ? undefined : "gap-3 py-4"}>
              <CardHeader>
                <CardTitle className={cn("flex items-center gap-2", LOOK_CARD_TITLE_IN_CARD)}>
                  <ImageIcon className="size-4 text-sky-600 dark:text-sky-400" />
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
                  <CompactEmpty
                    icon={<ImageIcon />}
                    title="No images yet"
                    hint="Add reference photos when creating or editing the lead."
                  />
                )}
              </CardContent>
            </Card>
    </>
  );

  const dealCard = (
    <>
            {/* Deal Info (if converted) */}
            {lead.deal && (
              <Card>
                <CardHeader>
                  <CardTitle className={LOOK_CARD_TITLE_IN_CARD}>Converted deal</CardTitle>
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
    </>
  );

  const aiCard = (
    <>
            {/* AI Score Card */}
            <AIScoreCard
              leadId={lead.id}
              aiScore={lead.aiScore ?? null}
              aiScoreReason={lead.aiScoreReason ?? null}
              aiScoredAt={lead.aiScoredAt ?? null}
            />
    </>
  );

  const suggestionsCard = (
    <>
            {/* Smart Suggestions */}
            <SmartSuggestions entityType="lead" entityId={lead.id} />
    </>
  );

  const scoreCard = (
    <>
            {/* Score Card: applied factors listed, the rest behind "Show all factors" */}
            <LeadScoreCard total={scoreBreakdown.total} factors={scoreBreakdown.factors} />
    </>
  );

  const keyDatesCard = (
    <>
            {/* Quick Info: a compact two-column list (it was four full rows). */}
            <Card className="gap-3 py-4">
              <CardHeader>
                <CardTitle className={LOOK_CARD_TITLE_IN_CARD}>Key dates</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                  <div className="min-w-0">
                    <dt className="text-detail text-muted-foreground">Created</dt>
                    <dd className="numeric">{format(istWallClock(lead.createdAt), "dd MMM yyyy")}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-detail text-muted-foreground">Last updated</dt>
                    <dd className="numeric">{format(istWallClock(lead.updatedAt), "dd MMM yyyy")}</dd>
                  </div>
                  {lead.followUpDate && (
                    <div className="min-w-0">
                      <dt className="text-detail text-muted-foreground">Follow-up</dt>
                      <dd className="numeric">{formatFollowUp(lead.followUpDate)}</dd>
                    </div>
                  )}
                  {lead.eventDate && (
                    <div className="min-w-0">
                      <dt className="text-detail text-muted-foreground">Event date</dt>
                      <dd className="numeric">{formatEventDay(lead.eventDate)}</dd>
                    </div>
                  )}
                </dl>
              </CardContent>
            </Card>
    </>
  );

  // ---- The sales desk: the same pieces, in tabs (lead_desk switch, off by default).
  // A switch that cannot be read means the long page, as before.
  const deskOn = await isHrOpsFlagOn("lead_desk").catch(() => false);
  if (deskOn) {
    const tab = deskTabFrom((await searchParams)?.tab);
    // "Next lead" walks this person's own due follow-ups; nobody else's.
    const dueIds = hasPermission(role, "leads:update")
      ? await leadViewer({ id: session?.user?.id, role })
          .then((viewer) => myDueFollowUps(viewer))
          .catch((e: unknown): string[] => {
            console.error("[LEAD_DESK_QUEUE]", leadId, e);
            return [];
          })
      : [];
    const calls = callsResult.success ? callsResult.data : null;
    // The newest call the AI could read, else the open next steps from the calls.
    const readCall = calls?.calls.find((c) => c.connected && !!c.summary && !!c.score) ?? null;
    // Failing that, the newest call someone wrote up by hand.
    const writtenCall = timeline?.find((e) => e.kind === "call" && !!e.detail) ?? null;
    const lastCall = readCall
      ? { text: readCall.summary!, at: readCall.at }
      : writtenCall
        ? { text: writtenCall.detail!, at: new Date(writtenCall.at).toISOString() }
        : null;
    // The same two figures Step 7 shows ("paid of total"). Without them (no
    // access to invoices, or another venue's) the payment card stays away.
    const money = inv && payTotal != null ? deskMoney(payTotal, inv.paid, BOOKING_ADVANCE_PCT) : null;
    const quoteLink = existingQuote && existingQuoteVisible ? existingQuote : null;
    return (
      <LeadDesk
        leadId={lead.id}
        name={titleDisplay.primary}
        contact={{ id: lead.contact.id, name: contactName, phone: lead.contact.phone ?? null, email: lead.contact.email ?? null }}
        status={lead.status}
        statusControl={statusControl}
        closingDay={closingDay}
        actions={quickActions}
        canUpdate={canUpdate}
        notices={
          <>
            {journeyFailed && (
              <StepNotice tone="warning" title="The step tracker couldn't load">
                Lead details, requirements and quotations are in the Booking tab; refresh the page to load the other steps.
              </StepNotice>
            )}
            {notices}
          </>
        }
        initialTab={tab}
        queue={dueIds.length ? deskQueuePlace(dueIds, lead.id) : null}
        followUp={{
          at: lead.followUpDate ? new Date(lead.followUpDate).toISOString() : null,
          overdue: deskOverdue(lead.followUpDate ? effectiveDue(new Date(lead.followUpDate)) : null),
        }}
        nextAction={result.mayChange ? nextAction : null}
        nextInline={
          nextAction?.focusField === "slot" && canUpdate ? (
            <RequirementField leadId={lead.id} field="slot" value={lead.slot ?? null} compact />
          ) : null
        }
        lastCall={lastCall}
        recent={timeline}
        event={{
          type: lead.eventType ?? null,
          day: eventDay,
          guests: lead.guestCount ?? null,
          slot: lead.slot ?? null,
          menu: lead.vegNonVeg?.trim() || null,
          venue: lead.preferredVenue?.name ?? null,
          area: areaLabel(lead.area) ?? (lead.area?.trim() || null),
        }}
        money={money}
        moneyNote={{
          slotHeld: !!journeyData?.payment?.slotBlock?.blocked,
          quoteHref: quoteLink ? `/quotations/${quoteLink.id}` : null,
          quoteNumber: quoteLink?.quoteNumber ?? null,
          newQuoteHref: canQuote && !existingQuote && lead.status !== "LOST" ? `/quotations/new?leadId=${lead.id}` : null,
        }}
        owner={{
          name: lead.assignedTo?.name ?? null,
          source: LEAD_SOURCE_LABELS[lead.source] ?? lead.source,
          team: lead.salesTeam ? salesTeamLabel(lead.salesTeam) : null,
          campaign: campaignName,
        }}
        steps={steps}
        stepsLoaded={!journeyFailed}
        stepCards={stepCards}
        callCount={calls?.total ?? 0}
        callsCard={callsCard}
        notesCard={notesCard}
        timelineCard={timelineCard}
        visitsCard={visitsCard}
        imagesCard={imagesCard}
        dealCard={dealCard}
        aiCard={aiCard}
        suggestionsCard={suggestionsCard}
        scoreCard={scoreCard}
        keyDatesCard={keyDatesCard}
        propertiesCard={propertiesCard}
        leadInfo={leadInfo}
        contactCard={contactCard}
      />
    );
  }

  return (
    <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
      {/* Header: title with the status beside it (a selector for editors), one
          line of key facts, then ONE action row (primary, everyday actions,
          "More"). Team and ad quality are properties: they sit in the strip
          below with follow-up / owner / area. */}
      <div className="space-y-4">
        <div>
          <PageHeader
            title={titleDisplay.primary}
            morphId={`lead-title-${lead.id}`}
            help={statusControl}
          />
          {/* Key facts: wraps between facts, never inside one. */}
          <ul
            className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13.5px] text-muted-foreground"
            aria-label="Key facts"
          >
            {keyFacts.map((f) => (
              <li key={f.key} className="inline-flex min-w-0 items-center gap-1.5">
                <f.icon className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />
                <span className={cn("break-words", f.strong && "font-medium text-foreground/90", f.numeric && "numeric")}>
                  {f.text}
                </span>
              </li>
            ))}
          </ul>
          {closingDay && <div className="mt-1.5">{closingDay}</div>}
        </div>
        {quickActionsFor(true)}
      </div>

      {notices}
      {propertiesCard}
      {stepper}
      <div className="space-y-4">
        {stepCards}
      </div>

      {/* Activity & insights: everything that isn't a step, unchanged. */}
      <section aria-labelledby="lead-activity-heading" className="space-y-4">
        <h2 id="lead-activity-heading" className={`flex items-center gap-2 ${LOOK_CARD_TITLE}`}>
          <ActivityIcon className="size-4 text-primary" />
          Activity &amp; insights
        </h2>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            {callsCard}
            {notesCard}
            {timelineCard}
            {visitsCard}
            {imagesCard}
            {dealCard}
          </div>

          {/* Right Column - Score */}
          <div className="space-y-6">
            {aiCard}
            {suggestionsCard}
            {scoreCard}
            {keyDatesCard}
          </div>
        </div>
      </section>
    </div>
  );
}
