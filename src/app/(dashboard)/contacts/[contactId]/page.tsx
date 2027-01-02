import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { format } from "date-fns";
import {
  PencilIcon,
  PlusIcon,
  MailIcon,
  PhoneIcon,
  BuildingIcon,
  MapPinIcon,
  CalendarIcon,
  UserIcon,
} from "lucide-react";

import { getContact } from "@/actions/contact.actions";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { istWallClock } from "@/lib/india-time";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { ListTabsList, ListTabsTrigger, SectionCard } from "@/components/ui/list-card";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_LABEL } from "@/lib/ui/workspace-look";
import { BUTTONS_IN_LOOK, CARDS_IN_LOOK, CARD_PADS_IN_LOOK } from "../_components/page-look";
import { Separator } from "@/components/ui/separator";
import {
  LEAD_STATUS_COLORS,
  BOOKING_STATUS_COLORS,
  LEAD_SOURCE_LABELS,
} from "@/lib/constants";
import { CommunicationTimeline } from "@/components/shared/communication-timeline";
import { Contact360Timeline } from "./_components/contact-360-timeline";
import { MacroButton } from "@/components/shared/macro-button";
import { ContactDeleteButton } from "./_components/contact-delete-button";
import { HostInviteButton } from "./_components/host-invite-button";
import { CallVibePushButton } from "./_components/callvibe-push-button";
import { AIEmailComposer } from "@/components/ai/ai-email-composer";
import { WhatsAppQuickSendDialog } from "@/components/shared/whatsapp-quick-send-dialog";
import { SmartSuggestions } from "@/components/ai/smart-suggestions";
import { SentimentTrendChart } from "@/components/ai/sentiment-trend-chart";
import { EnquiryStatusSelect } from "./_components/enquiry-status-select";
import { EnquiryVenueSelect } from "./_components/enquiry-venue-select";
import { EnquirySourceSelect } from "./_components/enquiry-source-select";
import { getVenues } from "@/actions/booking.actions";
import { EnquiryNotesPanel } from "./_components/enquiry-notes-panel";
import { CustomerAccessPanel } from "@/components/customer-app/customer-access-panel";
import { isCollectibleInvoice } from "@/lib/finance/issued-invoices";
import { ConsentPanel } from "@/components/customer-app/consent-panel";
import { ConciergePanel } from "@/components/customer-app/concierge-panel";
import { EnquiryRemindersPanel } from "./_components/enquiry-reminders-panel";
import { StatusPill } from "@/components/shared/status-pill";
import { enquiryStatusOption } from "../_components/enquiry-status";

export const metadata: Metadata = { title: "Contact Details" };

// ============================================================
// Contact Detail Page
// ============================================================

interface ContactDetailPageProps {
  params: Promise<{ contactId: string }>;
}

export default async function ContactDetailPage({
  params,
}: ContactDetailPageProps) {
  const { contactId } = await params;
  const [result, venuesResult, session] = await Promise.all([
    getContact(contactId),
    getVenues({ activeOnly: true }),
    auth(),
  ]);
  const canPushToCallVibe = !!session?.user?.role && hasPermission(session.user.role, "contacts:update");

  if (!result.success || !result.data) {
    notFound();
  }

  const contact = result.data;
  const venues = venuesResult.success
    ? venuesResult.data.map((v) => ({ id: v.id, name: v.name }))
    : [];
  const statusOption = enquiryStatusOption(contact.enquiryStatus);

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

  return (
    <div className={`space-y-6 ${CARDS_IN_LOOK} ${CARD_PADS_IN_LOOK}`}>
      {/* Heading: the name with its enquiry-status pill, the three things
          people do most on the right, the rarer ones in the row under it. */}
      <PageHeader
        eyebrow={
          contact.enquiryStatusAt ? (
            <span className="numeric">
              Updated {format(istWallClock(contact.enquiryStatusAt), "dd MMM yyyy")}
            </span>
          ) : undefined
        }
        title={`${contact.firstName} ${contact.lastName}`}
        help={<StatusPill label={statusOption.label} hue={statusOption.hue} size="sm" />}
        description={
          contact.company
            ? `${contact.designation ? contact.designation + " at " : ""}${contact.company}`
            : contact.type === "CORPORATE"
              ? "Corporate contact"
              : "Individual contact"
        }
        actions={
          <div className={`flex max-w-full flex-wrap items-center gap-2 ${BUTTONS_IN_LOOK}`}>
            <AIEmailComposer
              contactId={contact.id}
              contactName={`${contact.firstName} ${contact.lastName}`}
              contactEmail={contact.email}
            />
            <WhatsAppQuickSendDialog
              contactId={contact.id}
              contactName={`${contact.firstName} ${contact.lastName}`}
              contactPhone={contact.phone}
            />
            <Link href={`/contacts/${contact.id}/edit`} className={`${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`}>
              <PencilIcon className="size-4" aria-hidden />
              Edit
            </Link>
          </div>
        }
      >
        <div className={`flex flex-wrap items-center gap-2 ${BUTTONS_IN_LOOK}`}>
          <MacroButton entityType="CONTACT" entityId={contact.id} />
          {canPushToCallVibe && (
            <CallVibePushButton
              contactId={contact.id}
              status={contact.callvibeLastPushStatus ?? null}
              lastPushedAt={contact.callvibeLastPushedAt ?? null}
              error={contact.callvibeLastPushError ?? null}
            />
          )}
          {contact.email && <HostInviteButton contactId={contact.id} />}
          <ContactDeleteButton
            contactId={contact.id}
            contactName={`${contact.firstName} ${contact.lastName}`}
          />
        </div>
      </PageHeader>

      {contact.callvibeLastPushError && (contact.callvibeLastPushStatus === "FAILED" || contact.callvibeLastPushStatus === "SUCCESS") && (
        <p
          role={contact.callvibeLastPushStatus === "FAILED" ? "alert" : undefined}
          className={
            contact.callvibeLastPushStatus === "FAILED"
              ? "border-destructive/30 bg-destructive/5 text-destructive rounded-lg border px-3 py-2 text-sm break-words"
              : "text-muted-foreground rounded-lg border px-3 py-2 text-sm break-words"
          }
        >
          <span className="font-medium">
            {contact.callvibeLastPushStatus === "FAILED" ? "CallVibe push failed: " : "Pushed to CallVibe, with a note: "}
          </span>
          {contact.callvibeLastPushError}
        </p>
      )}

      {/* Tabs */}
      <Tabs defaultValue="overview">
        {/* The tab row scrolls sideways inside itself on a phone. */}
        <ListTabsList className="md:px-0">
          <ListTabsTrigger value="overview">Overview</ListTabsTrigger>
          <ListTabsTrigger value="leads" count={contact.leads.length}>
            Leads
          </ListTabsTrigger>
          <ListTabsTrigger value="bookings" count={contact.bookings.length}>
            Bookings
          </ListTabsTrigger>
          <ListTabsTrigger value="invoices" count={contact.invoices.length}>
            Invoices
          </ListTabsTrigger>
          <ListTabsTrigger value="communications">Communications</ListTabsTrigger>
          <ListTabsTrigger value="timeline">Timeline</ListTabsTrigger>
        </ListTabsList>

        {/* Overview Tab */}
        <TabsContent value="overview" className="mt-6 space-y-6">
          {/* Where this enquiry stands. Each choice saves as soon as it is picked. */}
          <SectionCard title="Enquiry">
            <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2 lg:grid-cols-3 [&_[data-slot=select-trigger]]:h-10 [&_[data-slot=select-trigger]]:w-full [&_[data-slot=select-trigger]]:rounded-[10px]">
              <div className="min-w-0 space-y-1.5">
                <p className={LOOK_LABEL}>Enquiry status</p>
                <EnquiryStatusSelect
                  contactId={contact.id}
                  currentStatus={contact.enquiryStatus ?? null}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <p className={LOOK_LABEL}>Hall / property</p>
                <EnquiryVenueSelect
                  contactId={contact.id}
                  currentVenueId={contact.enquiryVenueId ?? null}
                  venues={venues}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <p className={LOOK_LABEL}>Lead source</p>
                <EnquirySourceSelect
                  contactId={contact.id}
                  currentSource={contact.enquirySource ?? null}
                />
              </div>
            </div>
          </SectionCard>

          <div className="grid gap-6 md:grid-cols-2">
            {/* Contact Info Card */}
            <Card>
              <CardHeader>
                <CardTitle>Contact information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-3">
                  <UserIcon className="text-muted-foreground size-4" />
                  <div>
                    <p className={LOOK_LABEL}>Type</p>
                    <StatusBadge
                      status={contact.type}
                      colorMap={{
                        INDIVIDUAL: "bg-blue-500/12 text-blue-700 border-blue-500/25 dark:text-blue-300",
                        CORPORATE: "bg-purple-500/12 text-purple-700 border-purple-500/25 dark:text-purple-300",
                      }}
                    />
                  </div>
                </div>
                {contact.email && (
                  <div className="flex items-center gap-3">
                    <MailIcon className="text-muted-foreground size-4 shrink-0" />
                    {/* min-w-0 + break-all: an address is one unbreakable token
                        and would otherwise widen the card past the viewport. */}
                    <div className="min-w-0">
                      <p className={LOOK_LABEL}>Email</p>
                      <p className="break-all text-sm">{contact.email}</p>
                    </div>
                  </div>
                )}
                {contact.phone && (
                  <div className="flex items-center gap-3">
                    <PhoneIcon className="text-muted-foreground size-4" />
                    <div>
                      <p className={LOOK_LABEL}>Phone</p>
                      <p className="numeric text-sm">{contact.phone}</p>
                    </div>
                  </div>
                )}
                {contact.company && (
                  <div className="flex items-center gap-3">
                    <BuildingIcon className="text-muted-foreground size-4" />
                    <div>
                      <p className={LOOK_LABEL}>Company</p>
                      <p className="text-sm">
                        {contact.company}
                        {contact.designation && ` (${contact.designation})`}
                      </p>
                    </div>
                  </div>
                )}
                {(contact.address || contact.city || contact.state) && (
                  <div className="flex items-center gap-3">
                    <MapPinIcon className="text-muted-foreground size-4" />
                    <div>
                      <p className={LOOK_LABEL}>Address</p>
                      <p className="text-sm">
                        {[contact.address, contact.city, contact.state, contact.pincode]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    </div>
                  </div>
                )}
                <div className="flex items-center gap-3">
                  <CalendarIcon className="text-muted-foreground size-4" />
                  <div>
                    <p className={LOOK_LABEL}>Created</p>
                    <p className="numeric text-sm">
                      {format(istWallClock(contact.createdAt), "dd MMM yyyy")}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Tags & Notes Card */}
            <Card>
              <CardHeader>
                <CardTitle>Tags and notes</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className={`mb-2 ${LOOK_LABEL}`}>Tags</p>
                  {contact.tags.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {contact.tags.map((tag: string) => (
                        <Badge key={tag} variant="secondary">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    <p className="text-body text-muted-foreground">No tags</p>
                  )}
                </div>
                <Separator />
                <div>
                  <p className={`mb-2 ${LOOK_LABEL}`}>Notes</p>
                  <p className="whitespace-pre-wrap text-body leading-relaxed text-muted-foreground">
                    {contact.notes || "No notes"}
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Notes & call log + reminders — parity with the lead detail page.
              Both write through the shared CRM actions, so a reminder booked
              here shows up on /calendar and notifies the assignee. */}
          <div className="grid gap-6 md:grid-cols-2">
            <EnquiryNotesPanel contactId={contact.id} />
            <CustomerAccessPanel contactId={contact.id} />
            <ConsentPanel contactId={contact.id} />
            <EnquiryRemindersPanel contactId={contact.id} />
          </div>

          {/* Smart Suggestions */}
          <SmartSuggestions entityType="contact" entityId={contact.id} />

          {/* Sentiment Trend */}
          <SentimentTrendChart contactId={contact.id} />
        </TabsContent>

        {/* Leads Tab */}
        <TabsContent value="leads" className="mt-6">
          <SectionCard
            title="Leads"
            flush
            action={
              <Link href={`/leads/new?contactId=${contact.id}`} className={LOOK_BUTTON}>
                <PlusIcon className="size-4 text-primary" aria-hidden />
                Add lead
              </Link>
            }
          >
            <>
              {contact.leads.length === 0 ? (
                <EmptyState
                  className="border-t border-border py-10"
                  icon={<UserIcon />}
                  title="No leads yet"
                  description="Every enquiry this person raises will be listed here. Add one to start tracking it."
                />
              ) : (
                <div className="divide-y divide-border border-t border-border">
                  {contact.leads.map((lead: { id: string; title: string; status: string; source: string; eventType: string | null; eventDate: Date | string | null; assignedTo: { name: string | null } | null }) => (
                    <div
                      key={lead.id}
                      // flex-wrap: the money + status group is ~210px of the
                      // ~263px card interior at 375px, leaving the title ~50px.
                      // It now drops to its own line instead of being crushed.
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5 transition-colors hover:bg-muted/40"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/leads/${lead.id}`}
                          className="text-sm font-semibold tracking-[-0.01em] hover:underline"
                        >
                          {lead.title}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-body text-muted-foreground">
                          {lead.eventType && <span>{lead.eventType}</span>}
                          {lead.eventDate && (
                            <span className="numeric">
                              {format(istWallClock(lead.eventDate), "dd MMM yyyy")}
                            </span>
                          )}
                          {lead.assignedTo && (
                            <span>Assigned to {lead.assignedTo.name}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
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
                        <StatusBadge
                          status={lead.status}
                          colorMap={LEAD_STATUS_COLORS}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          </SectionCard>
        </TabsContent>

        {/* Bookings Tab */}
        <TabsContent value="bookings" className="mt-6">
          <SectionCard title="Bookings" flush>
            <>
              {contact.bookings.length === 0 ? (
                <EmptyState
                  className="border-t border-border py-10"
                  icon={<CalendarIcon />}
                  title="No bookings yet"
                  description="Confirmed events for this contact will appear here with their value and status."
                />
              ) : (
                <div className="divide-y divide-border border-t border-border">
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {contact.bookings.map((booking: any) => (
                    <div
                      key={booking.id}
                      // flex-wrap: the money + status group is ~210px of the
                      // ~263px card interior at 375px, leaving the title ~50px.
                      // It now drops to its own line instead of being crushed.
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5 transition-colors hover:bg-muted/40"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold tracking-[-0.01em]">{booking.eventName}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-body text-muted-foreground">
                          <span>{booking.eventType}</span>
                          <span className="numeric">
                            {format(istWallClock(booking.date), "dd MMM yyyy")}
                          </span>
                          <span>{booking.venue.name}</span>
                          <span className="numeric">{booking.guestCount} guests</span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="numeric text-sm font-semibold">
                          {formatCurrency(booking.totalAmount)}
                        </span>
                        <StatusBadge
                          status={booking.status}
                          colorMap={BOOKING_STATUS_COLORS}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          </SectionCard>
        </TabsContent>

        {/* Invoices Tab */}
        <TabsContent value="invoices" className="mt-6">
          <SectionCard title="Invoices" flush>
            <>
              {contact.invoices.length === 0 ? (
                <EmptyState
                  className="border-t border-border py-10"
                  icon={<MailIcon />}
                  title="No invoices yet"
                  description="Invoices raised against this contact's bookings will be listed here."
                />
              ) : (
                <div className="divide-y divide-border border-t border-border">
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {contact.invoices.map((invoice: any) => (
                    <div
                      key={invoice.id}
                      // flex-wrap: the money + status group is ~210px of the
                      // ~263px card interior at 375px, leaving the title ~50px.
                      // It now drops to its own line instead of being crushed.
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5 transition-colors hover:bg-muted/40"
                    >
                      <div className="min-w-0">
                        <p className="numeric text-sm font-semibold tracking-[-0.01em]">{invoice.invoiceNumber}</p>
                        <div className="mt-1 text-body text-muted-foreground">
                          <span className="numeric">Issued {format(istWallClock(invoice.issueDate), "dd MMM yyyy")}</span>
                          {" · "}
                          <span className="numeric">Due {format(istWallClock(invoice.dueDate), "dd MMM yyyy")}</span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <div className="text-right">
                          <p className="numeric text-sm font-semibold">
                            {formatCurrency(invoice.totalAmount)}
                          </p>
                          {isCollectibleInvoice(invoice.status) && Number(invoice.balanceDue) > 0 && (
                            <p className="numeric text-meta text-destructive">
                              {formatCurrency(invoice.balanceDue)} due
                            </p>
                          )}
                        </div>
                        <StatusBadge
                          status={invoice.status}
                          colorMap={{
                            DRAFT: "bg-muted text-foreground border-border",
                            SENT: "bg-blue-100 text-blue-800 border-blue-200",
                            PARTIALLY_PAID: "bg-amber-100 text-amber-800 border-amber-200",
                            PAID: "bg-green-100 text-green-800 border-green-200",
                            OVERDUE: "bg-red-100 text-red-800 border-red-200",
                            CANCELLED: "bg-muted text-muted-foreground border-border",
                            REFUNDED: "bg-purple-100 text-purple-800 border-purple-200",
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          </SectionCard>
        </TabsContent>
        {/* Communications Tab */}
        <TabsContent value="communications" className="mt-6 space-y-6">
          <ConciergePanel contactId={contact.id} />
          <CommunicationTimeline contactId={contact.id} />
        </TabsContent>

        {/* 360° Timeline Tab */}
        <TabsContent value="timeline" className="mt-6">
          <Contact360Timeline contactId={contact.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
