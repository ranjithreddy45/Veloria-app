import type { Metadata } from "next";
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
  ClockIcon,
  TrendingUpIcon,
  FileTextIcon,
  ImageIcon,
  UserPlus as UserPlusIcon,
  Megaphone as MegaphoneIcon,
} from "lucide-react";

import { getLead } from "@/actions/lead.actions";
import { leadOwnerOptions } from "@/lib/crm-venue-leads/pickers";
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
import { cn } from "@/lib/utils";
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
  const users = await leadOwnerOptions();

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

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left Column - Lead Details */}
        <div className="space-y-6 lg:col-span-2">
          {/* Lead Info */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Lead Information</CardTitle>
            </CardHeader>
            <CardContent>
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
                        {format(new Date(lead.eventDate), "dd MMM yyyy")}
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
                {lead.followUpDate && (
                  <div className="flex items-start gap-3">
                    <ClockIcon className="text-muted-foreground mt-0.5 size-4" />
                    <div className="space-y-1">
                      <p className="text-meta uppercase tracking-wide text-muted-foreground">Follow-up Date</p>
                      <p className="numeric text-sm font-medium">
                        {format(new Date(lead.followUpDate), "dd MMM yyyy")}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Inline (auto-save) editors — owner + next follow-up. Quick
                  edits without opening the full Edit form. */}
              <Separator className="my-4" />
              <p className="mb-3 text-meta font-medium uppercase tracking-wide text-muted-foreground">
                Quick edit
              </p>
              <LeadInlineFields
                leadId={lead.id}
                assignedToId={lead.assignedToId ?? null}
                followUpDate={lead.followUpDate ?? null}
                area={lead.area ?? null}
                users={users}
                canEdit={canUpdate}
                canAssign={canAssign}
                viewerId={session?.user?.id ?? null}
              />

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
            </CardContent>
          </Card>

          {/* Every call with this lead and what the AI took from it — the
              Engagement call log, but for this one lead. */}
          <LeadCallInsights
            data={callsResult.success ? callsResult.data : null}
            error={callsResult.success ? undefined : callsResult.error}
          />

          {/* Contact Info */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">Contact</CardTitle>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/contacts/${lead.contact.id}`}>
                  View Contact
                </Link>
              </Button>
            </CardHeader>
            <CardContent>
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
            </CardContent>
          </Card>

          {/* Notes & call log — editable, multiple entries per user */}
          <CrmNotesPanel leadId={lead.id} canWrite={canUpdate} />

          {/* Site visits / tastings booked for this lead */}
          <LeadSiteVisits leadId={lead.id} />

          {/* Quotations raised from this lead */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">Quotations</CardTitle>
              {canQuote && (
                <Button size="sm" variant="outline" asChild>
                  <Link href={`/quotations/new?leadId=${lead.id}`}>
                    <FileTextIcon className="mr-2 size-4" />
                    New Quotation
                  </Link>
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {lead.salesQuotations && lead.salesQuotations.length > 0 ? (
                <div className="divide-y">
                  {lead.salesQuotations.map((q) => (
                    <Link
                      key={q.id}
                      href={`/quotations/${q.id}`}
                      className="-mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-muted/50"
                    >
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
                      </div>
                      {/* shrink-0 so the money is never squeezed; stacked over
                          the status pill on a phone where a row of both plus
                          the quote number does not fit. */}
                      <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                        <span className="numeric text-sm font-semibold">
                          {formatCurrency(q.grandTotal)}
                        </span>
                        <StatusBadge
                          status={q.status}
                          colorMap={{
                            DRAFT: "bg-muted text-foreground border-border",
                            PENDING_APPROVAL: "bg-amber-100 text-amber-800 border-amber-200",
                            APPROVED: "bg-green-100 text-green-800 border-green-200",
                            SENT: "bg-blue-100 text-blue-800 border-blue-200",
                            REJECTED: "bg-red-100 text-red-800 border-red-200",
                          }}
                        />
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  className="py-10"
                  icon={<FileTextIcon />}
                  title="No quotations yet"
                  description="Once you've collected the event details, build one with the calculator — the customer and event info will be pre-filled."
                />
              )}
            </CardContent>
          </Card>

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
                    <span className="numeric">
                      {format(new Date(lead.followUpDate), "dd MMM yyyy")}
                    </span>
                  </div>
                )}
                {lead.eventDate && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Event Date</span>
                    <span className="numeric">
                      {format(new Date(lead.eventDate), "dd MMM yyyy")}
                    </span>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
