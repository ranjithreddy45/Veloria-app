import { scheduleLeadsAssignedNotify } from "@/lib/crm/lead-assigned-notify";
import { isPhoneLead } from "@/lib/crm/call-lead";
import { sendLeadWelcomeEmail } from "@/lib/crm/lead-welcome-email";
import { getDefaultLeadOwnerId } from "@/lib/crm/default-lead-owner";
import { resolveLeadArea, type AreaSource } from "@/lib/crm/areas";
import { canonicalPhone } from "@/lib/phone";
import { welcomeGreetingName } from "@/lib/crm/greeting-name";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logActivity } from "@/lib/activity-logger";
import { calculateLeadScore } from "@/lib/lead-scoring";
import { evaluateAssignmentRules } from "@/lib/assignment/evaluate";
import { sendWhatsApp, WHATSAPP_TEMPLATES } from "@/lib/integrations/whatsapp";
import { formatWhatsAppFailure } from "@/lib/whatsapp/failure-reason";
import { runLeadIntake, leadSlaDeadline } from "@/lib/lead-pipeline";
import { attachAttributionToLead, type AttributionInput } from "@/lib/attribution";
import { syncLeadToWhatsAppProvider } from "@/lib/integrations/lead-sync";
import { scheduleAutoPushToCallVibe } from "@/lib/integrations/callvibe/push";
import { normalizePhone } from "@/lib/sales/lead-import";
import { coarseContactWhere, matchesContactKey, phoneDigits } from "@/lib/dedup";
import { toEnquirySource, eventTypeTag, classifyWebChannel } from "@/lib/enquiry-source";
import { recordConsent, type ConsentPurpose } from "@/lib/privacy/consent";
import { teamForEventType, type SalesTeamKey } from "@/lib/crm/sales-team";
import { tryRecordLeadChange } from "@/lib/crm/lead-history";
import { istDateKey } from "@/lib/india-time";

/** The event's India day, or null when a form sent something that is not a date. */
function eventDayKey(value: string): string | null {
  try {
    return istDateKey(value);
  } catch {
    return null;
  }
}

/**
 * An email is only worth storing if it could plausibly be delivered to. Same
 * reasoning as normalizePhone: a junk value ("false", "-", "N/A") looks real in
 * the CRM and costs someone a wasted follow-up, so drop it instead.
 */
function normalizeExternalEmail(raw?: string): string | undefined {
  const v = (raw ?? "").trim();
  if (!v) return undefined;
  // Deliberately loose — this rejects nonsense, it does not police RFC 5322.
  return /^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/.test(v) ? v : undefined;
}

/**
 * One stable way to write a phone number.
 *
 * WHY THIS IS CAREFUL ABOUT COUNTRY CODES: an earlier version prepended +91 to
 * ANY bare 10-digit number. A US enquiry typed as "4155552671" — also exactly
 * ten digits — was silently stored as "+914155552671", a wrong Indian number
 * nobody can ring. Guessing a country code is worse than admitting we don't
 * know one.
 *
 * The rules, in order of confidence:
 *   1. Already E.164 ("+…") or an international prefix ("00…") → trust the code
 *      the caller gave. Google/Meta lead forms always send this shape, so every
 *      foreign AD lead lands here and is safe.
 *   2. Bare 10 digits starting 6-9 → an Indian mobile (that range is reserved
 *      for them), so +91 is a safe inference.
 *   3. Anything else → keep the digits EXACTLY as given and invent nothing.
 *
 * Residual ambiguity, stated plainly: a bare US number in the 6-9 area-code
 * range (e.g. 917…) is indistinguishable from an Indian mobile without a country
 * hint, and will still be read as Indian. Only a country selector on the form
 * can close that, which is a product change, not a parsing one.
 */

/** The country code of an E.164 number, or null when it carries none. */
function countryCodeOf(phone: string | null | undefined): string | null {
  const v = (phone ?? "").trim();
  if (!v.startsWith("+")) return null;
  const digits = v.replace(/\D/g, "");
  // Longest-first so +971 isn't read as +97; 1-3 digit codes cover E.164.
  for (const len of [3, 2, 1]) {
    const head = digits.slice(0, len);
    if (KNOWN_COUNTRY_CODES.has(head)) return head;
  }
  return digits.slice(0, 2); // unknown code — compare on a stable prefix
}

/** Codes we actually see. Only used to compare two numbers, never to assign one. */
const KNOWN_COUNTRY_CODES = new Set([
  "91", "1", "44", "971", "65", "61", "60", "966", "974", "968", "973", "94", "977", "880", "92", "49", "33", "39", "31", "27", "254", "255", "234", "64", "81", "82", "86", "7",
]);

/**
 * DPDP consent evidence captured by the form that produced this lead. Written
 * as a ConsentRecord against the resolved contact (new OR matched) so the
 * ledger answers "did this person agree, on which form, when" — it never
 * blocks or fails the capture. External webhooks simply leave it undefined.
 */
export interface LeadConsentInput {
  given: boolean;
  /** Route / form slug the person ticked the box on, e.g. "/api/landing-lead". */
  source: string;
  purpose?: ConsentPurpose;
  /** The exact sentence shown. Defaults to the shared enquiry wording. */
  text?: string | null;
  /** Raw IP (hashed before storage) / UA when the caller already has them. */
  ip?: string | null;
  userAgent?: string | null;
}

interface ExternalLeadData {
  /**
   * Answer the caller as soon as the lead row is durably saved, and run the
   * enrichment tail (attribution, welcome message, intake, referral) after the
   * response has gone out.
   *
   * ONLY for paths where a human is watching a spinner — the public landing
   * form. Provider webhooks leave this off: nobody is waiting on those, and
   * completing everything inside the request is the simpler guarantee.
   *
   * Safe because the tail is entirely post-write. By the time it runs, the
   * contact and the lead already exist and are visible in the CRM; the tail
   * only decorates them. If it fails, we have an un-enriched lead, which is a
   * far better outcome than the lead never arriving.
   */
  deferTail?: boolean;
  name: string;
  email?: string;
  phone?: string;
  source: string;
  /**
   * The exact LeadSource to store, when the caller already knows it (the Push
   * API validates a source slug against its own map). Omitted by every older
   * caller, which keeps getting mapSource(source) exactly as before.
   */
  leadSource?: string;
  message?: string;
  eventType?: string;
  eventDate?: string;
  guestCount?: number;
  /**
   * The guest answer as the customer picked it ("Under 50", "800–1,200") and
   * its bounds (null = open-ended). guestCount still carries one number for
   * old reports; see crm/guest-band.ts.
   */
  guestBand?: { band: string; min: number | null; max: number | null };
  estimatedValue?: number; // budget — feeds scoring
  perPlateBudget?: number; // ×guestCount estimates value when no budget given
  venueId?: string; // preferred venue
  /** Where in Bengaluru, if the caller knows it (a key or label from crm/areas). Otherwise read from the form answers. */
  area?: string;
  /** Recorded as Lead.areaSource when `area` is used (default "given"); "campaign" = from the ad campaign. */
  areaSource?: AreaSource;
  /**
   * The team CRM this lead belongs in, when the caller knows it better than
   * the event type does (the Corporate Google Ads campaign). Otherwise the
   * team comes from the event type, as before.
   */
  salesTeam?: SalesTeamKey;
  customFields?: Record<string, unknown>;
  /** First-touch marketing attribution (utm/gclid/fbclid/referrer) — best-effort. */
  attribution?: AttributionInput;
  /**
   * Provider's own lead identifier (Facebook leadgen_id / Google lead_id).
   * Used as an idempotency key so provider webhook retries do not create
   * duplicate Lead rows. Persisted into the lead description as
   * `[ext:<externalId>]` and matched on subsequent deliveries.
   */
  externalId?: string;
  /** Consent evidence from the capturing form — recorded, never enforced here. */
  consent?: LeadConsentInput;
  /**
   * Skip folding this enquiry into the contact's open lead. For a caller that
   * has ALREADY decided this is a new lead under stricter rules (the Push API:
   * same country, same event, within its window) and must not have that
   * decision overridden by the looser fold below. Omitted by every other caller.
   */
  skipOpenLeadFold?: boolean;
  /**
   * Extra writes that must commit atomically WITH the new lead row — or not at
   * all. Runs inside the same transaction as lead.create; if it throws, the
   * lead is rolled back too. Only called when a new lead is created.
   */
  inLeadTransaction?: (tx: Prisma.TransactionClient, lead: { id: string; contactId: string; status: string; createdAt: Date }) => Promise<void>;
  /** Don't send the automatic WhatsApp welcome message for this lead. */
  suppressAutoWelcome?: boolean;
  /**
   * Send the customer nothing automatic for this lead: no welcome, no instant
   * first response, no nurture enrolment. For a customer who is in the middle
   * of a WhatsApp chat with the AI agent, where a canned "thanks for getting in
   * touch" would land inside the conversation. Staff alerts, the owner and the
   * first-response clock are unchanged.
   */
  holdCustomerMessages?: boolean;
  /**
   * The lead was made from a phone call the team handled (CallVibe creates one
   * when a rep talks to, or dials, a number we hold no lead for). Nobody needs
   * telling: no first-response clock (so no SLA warnings or escalations), no
   * "lead assigned" notice, no new-lead group email, no staff tasks or notices
   * from intake workflows, no "auto first-response failed" alert. It still gets
   * an owner, its team, scoring, and the same customer-facing messages.
   * See src/lib/crm/call-lead.ts.
   */
  fromCall?: boolean;
  /**
   * A PAST enquiry being imported (a Meta lead-ads backfill), not one arriving
   * now. The lead and any new contact are dated `receivedAt`; there is no
   * speed-to-lead clock (a two-week-old enquiry is not "first reply overdue"
   * and must not page every manager); and nothing customer- or rep-facing
   * fires — no welcome, no workflows or cadences, no per-lead alerts, which
   * for a few hundred imported leads would be a flood. It still gets an owner
   * and its sales team. It also folds into the contact's lead from the same
   * few days whatever its status, because that is usually the same enquiry
   * already brought in another way (the Google Sheet sync), worked or not.
   */
  historical?: { receivedAt: Date };
  /**
   * When the person actually made the enquiry, if the provider says so (Meta's
   * created_time). The lead and any new contact carry this date instead of the
   * moment we happened to process it — a webhook retried hours later still
   * shows when the customer wrote in. Ignored if it is in the future.
   */
  occurredAt?: Date;
}

/** How close (either side) an existing lead must be to count as the same past enquiry. */
const HISTORICAL_MATCH_MS = 3 * 24 * 60 * 60 * 1000;

/** Postgres serialization failure (SQLSTATE 40001), as Prisma reports it. */
function isSerializationFailure(e: unknown): boolean {
  const err = e as { code?: string; message?: string; meta?: { code?: string } } | null;
  return (
    err?.code === "P2034" ||
    err?.meta?.code === "40001" ||
    /could not serialize access|40001|write conflict|deadlock/i.test(String(err?.message ?? ""))
  );
}

/**
 * Build the stable idempotency marker embedded in a lead's description.
 * Provider redeliveries carry the same externalId, so we can detect and
 * short-circuit duplicate captures without a schema change.
 */
/**
 * Run work after the HTTP response has been flushed.
 *
 * This used to go through Next's `after()`, which keeps a SERVERLESS
 * invocation alive past the response. Production is a long-lived pm2 process
 * now, where a detached promise simply runs to completion — and `after()`
 * was crashing on it: once the tail finished, Next tried to close the
 * already-flushed response stream and logged
 * "controller[kState].transformAlgorithm is not a function" on nearly every
 * public-form lead. The response is sent first either way; the tail is only
 * ever decoration (attribution, notifications, intake). Errors are caught so
 * they can never surface as an unhandled rejection.
 */
function scheduleAfterResponse(work: () => Promise<void>) {
  void work().catch((e) => console.error("[LeadCapture] deferred tail failed:", e));
}

function externalIdMarker(externalId: string): string {
  return `[ext:${externalId.trim()}]`;
}

/**
 * Capture a lead from an external source (Facebook Ads, Google Ads, Generic API, etc.)
 * Creates or finds the contact, creates a lead, assigns via rules, and sends notifications.
 */
export async function captureLeadFromExternal(data: ExternalLeadData) {
  try {
    // Idempotency guard: provider webhooks (Facebook leadgen_id / Google
    // lead_id) redeliver on slow responses or non-2xx, which would otherwise
    // create duplicate leads. If we've already captured this external id,
    // return the existing lead instead of creating a new one.
    const externalId = data.externalId?.trim();
    if (externalId) {
      const existing = await prisma.lead.findFirst({
        // A deleted lead must never swallow a new enquiry: redelivering its id
        // used to return "already exists" and leave no live lead at all.
        where: { description: { contains: externalIdMarker(externalId) }, deletedAt: null },
        select: { id: true, contactId: true },
      });
      if (existing) {
        // Re-link attribution on redelivery so retried webhooks refresh the
        // campaign mapping without duplicating the row (upserts on leadId).
        if (data.attribution) {
          await attachAttributionToLead(existing.id, {
            ...data.attribution,
            source: data.attribution.source || data.source,
          });
        }
        return {
          success: true,
          leadId: existing.id,
          contactId: existing.contactId,
          deduped: true,
        };
      }
    }

    // ------------------------------------------------------------
    // Sanitise contact details BEFORE they touch the CRM.
    //
    // This is the single choke point every external capture goes through
    // (Google Ads, Facebook, the public widget, the partner API), so the guard
    // belongs here rather than in each webhook. A real case: the Google Ads
    // lead-form payload carried `string_value: false` for an unfilled column,
    // the webhook coerced it with String(...) — `??` only skips null/undefined,
    // so `false` survived — and the literal text "false" was saved as the
    // customer's phone number. Staff then tried to ring it.
    //
    // normalizePhone requires >= 7 digits and returns null for anything else,
    // so "false"/"null"/"undefined"/"N/A" are all dropped rather than stored.
    // Dropping is the right call: a blank phone is obviously missing, whereas a
    // junk phone looks real and wastes someone's time.
    // ------------------------------------------------------------
    // normalizePhone rejects junk (needs >= 7 digits) but preserves whatever
    // shape a "+" number arrived in — "+91 96113 60491" keeps its spaces. Store
    // the CANONICAL form instead, so the CRM shows one consistent number and a
    // later exact-match lookup elsewhere in the app has a stable value to hit.
    // An Indian 10-digit number is stored as +91XXXXXXXXXX; anything already
    // country-coded keeps its code.
    const validPhone = normalizePhone(data.phone);
    const cleanPhone = validPhone ? canonicalPhone(validPhone) : undefined;
    const cleanEmail = normalizeExternalEmail(data.email);
    if (data.phone && !cleanPhone) {
      console.warn(
        `[LeadCapture] Dropped an unusable phone from "${data.source}": ${JSON.stringify(data.phone)}`
      );
    }
    if (data.email && !cleanEmail) {
      console.warn(
        `[LeadCapture] Dropped an unusable email from "${data.source}": ${JSON.stringify(data.email)}`
      );
    }

    // Parse the name into first/last
    // The enquiry's real date, when the provider gave one (never a future date).
    const enquiryCandidate = data.historical?.receivedAt ?? data.occurredAt;
    const enquiryAt =
      enquiryCandidate && !Number.isNaN(enquiryCandidate.getTime()) && enquiryCandidate.getTime() <= Date.now()
        ? enquiryCandidate
        : undefined;

    const nameParts = data.name.trim().split(/\s+/);
    const firstName = nameParts[0] || "Unknown";
    const lastName = nameParts.slice(1).join(" ") || "";

    // Find or create contact
    let contact = null;

    // Match an EXISTING contact format-insensitively.
    //
    // A plain `where: { phone }` equality match is wrong here, because the same
    // person arrives written several ways: Google Ads sends E.164 ("+919611360491"),
    // the widget and manual entry usually hold ten bare digits, and imports carry
    // spaces, dashes or a leading 0. An exact match misses all of those, so an ad
    // lead from an existing customer silently created a SECOND contact.
    //
    // `phoneDigits` reduces any of those to the same last-10-digit key, and this
    // is the same coarse-filter-then-exact-match pattern the rest of the app's
    // dedupe already uses — so legacy rows in any format still match.
    if (cleanEmail || cleanPhone) {
      const where = coarseContactWhere(cleanEmail, cleanPhone);
      if (where) {
        // No `take`: see coarseContactWhere. A cap here made a repeat customer a
        // second contact whenever 25 others shared their last four digits.
        const candidates = await prisma.contact.findMany({
          where: { ...where, deletedAt: null },
        });
        const matched = matchesContactKey(candidates, cleanEmail, cleanPhone);
        // COUNTRY GUARD. matchesContactKey compares the LAST 10 DIGITS, which is
        // right for +91 / 0 / spacing variants of one Indian number but collides
        // across countries: US "+1 415 555 2671" and a bare "4155552671" both
        // reduce to 4155552671. Merging two different people is worse than
        // creating a duplicate — you lose data and ring a stranger. So when BOTH
        // numbers state a country and the countries differ, reject the match.
        // (An email match is unambiguous and is never rejected by this.)
        const incomingCc = countryCodeOf(cleanPhone);
        contact =
          matched.find((c) => {
            if (cleanEmail && normalizeExternalEmail(c.email ?? undefined) === cleanEmail) return true;
            const candidateCc = countryCodeOf(c.phone);
            if (incomingCc && candidateCc && incomingCc !== candidateCc) return false;
            return true;
          }) ?? null;
      }
    }

    // Normalised once — used for the contact tag below.
    const eventTag = eventTypeTag(data.eventType);

    // WHICH CHANNEL DID THIS ACTUALLY COME FROM?
    //
    // toEnquirySource maps the integration NAME ("website", "widget") — fine
    // for an ad webhook, where the integration IS the channel. It is wrong for
    // the website, where every visitor arrives through the same form but from
    // completely different places: organic search, a paid ad, a wedding blog,
    // or by typing the URL. Crediting all of them to "Lead form" describes the
    // mechanism and hides the channel you actually buy.
    //
    // So when a capture carries attribution, let that decide. The click ids and
    // utm tags are stamped by the platform or the campaign, and outrank a
    // guess made from the integration's own name.
    const namedChannel = toEnquirySource(data.source);
    const observedChannel = classifyWebChannel(data.attribution);
    // Only let the observation override the name for FORM-ish captures. An ad
    // webhook already knows exactly which ad platform delivered it, and must
    // not be second-guessed by a stray referrer header.
    const channel =
      namedChannel === "LEAD_FORM" && observedChannel ? observedChannel : namedChannel;

    // Remember whether this person already existed BEFORE the create below —
    // only a pre-existing contact can possibly hold an open lead.
    const isExistingContact = !!contact;

    if (!contact) {
      contact = await prisma.contact.create({
        data: {
          firstName,
          lastName,
          email: cleanEmail || null,
          phone: cleanPhone || null,
          // Credit the marketing channel at the moment of capture — this is the
          // only point where we still know how this person reached us.
          enquirySource: channel,
          // Tags carry WHAT THE EVENT IS — "Wedding", "Baby Shower" — which is
          // what staff scan the list for. The capture CHANNEL used to be
          // stamped here instead, filling every row with a "google_ads" chip
          // and crowding the useful label out; the channel now has its own
          // column (enquirySource) with its own filter and export.
          tags: eventTag ? [eventTag] : [],
          ...(enquiryAt ? { createdAt: enquiryAt } : {}),
        },
      });
    }

    // An existing contact re-enquiring through a paid channel must record it.
    // Only fill a BLANK source: overwriting would let a later Direct walk-in
    // erase the Google Ads credit that actually won the customer.
    if (contact && !contact.enquirySource) {
      await prisma.contact
        .update({ where: { id: contact.id }, data: { enquirySource: channel } })
        .catch(() => {}); // best-effort: never fail a capture over attribution
      contact.enquirySource = channel;
    }

    // If an existing contact was missing email or phone, enrich the contact record with the newly provided info
    if (contact && cleanEmail && !contact.email) {
      await Promise.resolve(
        prisma.contact.update({ where: { id: contact.id }, data: { email: cleanEmail } })
      ).catch(() => {});
      contact.email = cleanEmail;
    }
    if (contact && cleanPhone && !contact.phone) {
      await Promise.resolve(
        prisma.contact.update({ where: { id: contact.id }, data: { phone: cleanPhone } })
      ).catch(() => {});
      contact.phone = cleanPhone;
    }
    if (contact && (!contact.firstName || contact.firstName === "Unknown") && firstName !== "Unknown") {
      await Promise.resolve(
        prisma.contact.update({ where: { id: contact.id }, data: { firstName, lastName } })
      ).catch(() => {});
      contact.firstName = firstName;
      contact.lastName = lastName;
    }

    // Consent ledger (DPDP). Recorded once the contact is known — every path
    // below (fold into an open lead, create, or lose the race) keeps this same
    // contact, so the evidence is attached to the right person either way.
    // Awaited (one insert) so a serverless freeze can't drop it; never throws.
    if (data.consent?.given) {
      await recordConsent({
        subjectType: "CONTACT",
        subjectId: contact.id,
        email: cleanEmail ?? null,
        phone: cleanPhone ?? null,
        purpose: data.consent.purpose ?? "ENQUIRY_RESPONSE",
        source: data.consent.source,
        consentText: data.consent.text ?? null,
        ip: data.consent.ip,
        userAgent: data.consent.userAgent,
      });
    }

    // ------------------------------------------------------------------
    // REPEAT-ENQUIRY GUARD — the actual lead-duplication fix.
    // The same person enquiring again (form resubmit, second ad click, a
    // WhatsApp after the web form) used to mint a brand-new Lead every time,
    // splitting one customer's story across duplicate pipeline rows. If this
    // contact already has an OPEN lead (not Won/Lost/deleted), fold the new
    // enquiry into it: append what they said, fill any still-blank event
    // fields, and return that lead. A closed lead does NOT block — a past
    // customer enquiring for a new event correctly gets a fresh lead.
    // ------------------------------------------------------------------
    // Where in Bengaluru (crm/areas): an explicit value, the customer's own
    // form answer, their preferred venue, or an area named in the enquiry.
    const venueName = data.venueId
      ? ((await prisma.venue
          .findUnique({ where: { id: data.venueId }, select: { name: true } })
          .catch(() => null))?.name ?? null)
      : null;
    const resolvedArea = resolveLeadArea({ given: data.area, venueName, text: data.message });
    const areaInfo =
      data.areaSource && resolvedArea.source === "given"
        ? { area: resolvedArea.area, source: data.areaSource }
        : resolvedArea;

    if (isExistingContact && !data.skipOpenLeadFold) {
      const receivedAt = data.historical?.receivedAt;
      const openLead = await prisma.lead.findFirst({
        where: {
          contactId: contact.id,
          deletedAt: null,
          OR: [
            { status: { notIn: ["WON", "LOST"] } },
            // A past enquiry also matches a closed lead from the same few days.
            ...(receivedAt
              ? [
                  {
                    createdAt: {
                      gte: new Date(receivedAt.getTime() - HISTORICAL_MATCH_MS),
                      lte: new Date(receivedAt.getTime() + HISTORICAL_MATCH_MS),
                    },
                  },
                ]
              : []),
          ],
        },
        orderBy: { createdAt: "desc" },
      });
      // (Audit fix) Only fold when it plausibly IS the same event. A different
      // event type, or a different concrete event date, is a genuinely new
      // opportunity (the same family can plan a wedding AND a corporate event)
      // and must become its own lead — blank incoming fields still fold.
      const sameEvent =
        openLead != null &&
        (!data.eventType ||
          !openLead.eventType ||
          data.eventType.trim().toLowerCase() === openLead.eventType.trim().toLowerCase()) &&
        (!data.eventDate ||
          !openLead.eventDate ||
          eventDayKey(data.eventDate) === istDateKey(openLead.eventDate));
      if (openLead && sameEvent) {
        const stamp = istDateKey(receivedAt ?? new Date());
        const note = receivedAt
          ? `Form answers from ${data.source}, enquiry of ${stamp}${data.message ? ` — ${data.message}` : ""}`
          : `Re-enquired via ${data.source} on ${stamp}${data.message ? ` — ${data.message}` : ""}`;
        const filledEventType = !openLead.eventType && data.eventType ? data.eventType : null;
        await prisma.lead
          .update({
            where: { id: openLead.id },
            data: {
              // (Audit fix) Persist the incoming externalId marker on the fold
              // path too, so a webhook REDELIVERY of the same provider lead hits
              // the top-of-function idempotency check instead of appending a
              // duplicate re-enquiry note on every retry.
              description: [
                openLead.description,
                note,
                externalId ? externalIdMarker(externalId) : null,
              ]
                .filter(Boolean)
                .join("\n"),
              // Fill only what the open lead is still missing — a repeat
              // enquiry must never overwrite details a rep already recorded.
              eventType: openLead.eventType ?? data.eventType ?? undefined,
              eventDate:
                openLead.eventDate ??
                (data.eventDate ? new Date(data.eventDate) : undefined),
              guestCount: openLead.guestCount ?? data.guestCount ?? undefined,
              // The band travels with the count it came from: fill it only
              // when the open lead had no guest figure at all.
              ...(openLead.guestCount == null && !openLead.guestBand && data.guestBand
                ? {
                    guestBand: data.guestBand.band,
                    guestMin: data.guestBand.min,
                    guestMax: data.guestBand.max,
                  }
                : {}),
              preferredVenueId: openLead.preferredVenueId ?? data.venueId ?? undefined,
              // Fill a missing area, but never undo a person's choice (incl. clearing it).
              ...(!openLead.area && openLead.areaSource !== "manual" && areaInfo.area
                ? { area: areaInfo.area, areaSource: areaInfo.source }
                : {}),
              // An event type filled in here also sorts the lead into its team,
              // unless a person already placed it.
              ...(!openLead.salesTeam && !openLead.salesTeamManual && (data.salesTeam || filledEventType)
                ? { salesTeam: data.salesTeam ?? teamForEventType(filledEventType) }
                : {}),
            },
          })
          .catch(() => {}); // enrichment is best-effort; the dedup return below is the point
        try {
          const sysId = await getSystemUserId();
          if (sysId) {
            await logActivity({
              userId: sysId,
              action: "re_enquired",
              entityType: "Lead",
              entityId: openLead.id,
              changes: { source: data.source },
            });
          }
        } catch {
          // non-critical
        }
        return {
          success: true,
          leadId: openLead.id,
          contactId: contact.id,
          deduped: true,
        };
      }
    }

    // Derive an estimated value: explicit budget, else per-plate × guests.
    const estimatedValue =
      data.estimatedValue && data.estimatedValue > 0
        ? data.estimatedValue
        : data.perPlateBudget && data.guestCount
          ? data.perPlateBudget * data.guestCount
          : null;

    // Calculate lead score — now fed the FULL signal set (budget included).
    let score = 0;
    try {
      score = calculateLeadScore({
        source: (data.leadSource ?? mapSource(data.source)),
        guestCount: data.guestCount,
        eventDate: data.eventDate ? new Date(data.eventDate) : null,
        estimatedValue,
        status: "NEW",
      });
    } catch {
      // Scoring is optional
    }

    // Evaluate assignment rules to auto-assign — with the same lead shape the
    // rules are written against and that speed-to-lead used to re-check them
    // with: the LeadSource enum (GOOGLE_ADS, not "google_ads"), status NEW, and
    // the real score / guests / value. Capture used to pass only the raw source
    // string, so a Source, Status or numeric rule mis-evaluated here and only
    // came right when speed-to-lead re-ran the rules afterwards.
    let assignedToId: string | null = null;
    try {
      const assignResult = await evaluateAssignmentRules({
        source: data.leadSource ?? mapSource(data.source),
        eventType: data.eventType,
        status: "NEW",
        score,
        guestCount: data.guestCount ?? 0,
        estimatedValue: estimatedValue ?? 0,
        area: areaInfo.area ?? "",
      });
      if (assignResult) {
        assignedToId = assignResult;
      }
    } catch {
      // Assignment rules are optional; proceed without assignment
    }

    // Fallback owner — an inbound lead must NEVER land orphaned. The Leads list
    // defaults to "My leads" (assignedToId = viewer), so an unassigned lead is
    // invisible to everyone until someone thinks to switch to "All leads". That
    // silently hides ad/website leads from the people who need to act on them
    // (this is exactly why a Google Ads test lead "wasn't coming into the app").
    // If no assignment rule matched, fall back to the default lead owner
    // (DEFAULT_LEAD_OWNER_EMAIL, see crm/default-lead-owner) so every captured
    // lead surfaces for someone by default.
    let ownerIsFallback = false;
    if (!assignedToId) {
      const fallbackOwner = await getDefaultLeadOwnerId();
      if (fallbackOwner) {
        assignedToId = fallbackOwner;
        ownerIsFallback = true;
      }
    }

    // Create the lead — stamp the speed-to-lead SLA clock on capture.
    //
    // Idempotency under concurrent webhook redelivery: the pre-check above is a
    // non-atomic find, so two parallel deliveries of the same externalId can both
    // miss it and both reach here. We re-check the marker inside a Serializable
    // transaction and create atomically; concurrent inserts for the same id then
    // conflict (write-skew), one transaction aborts, and we fall back to returning
    // the row the winner created instead of duplicating the lead + side effects.
    const systemUserId = await getSystemUserId();
    let lead: { id: string; contactId: string | null } & Record<string, any>;
    try {
      // The Serializable transaction exists for exactly one reason: to make the
      // externalId re-check and the insert atomic. That is the only race here.
      //
      // With no externalId — the public landing form — there is nothing to
      // re-check, and wrapping a lone INSERT in BEGIN/COMMIT buys several extra
      // network round-trips to Neon on the one path where a person is sitting
      // watching a spinner. So take the transaction only when it does something.
      const leadData: Prisma.LeadUncheckedCreateInput = {
        title: `${data.source} Lead — ${firstName} ${lastName}`.trim(),
        description: [
          data.message || `Auto-captured from ${data.source}`,
          externalId ? externalIdMarker(externalId) : null,
        ]
          .filter(Boolean)
          .join(" "),
        status: "NEW",
        source: (data.leadSource ?? mapSource(data.source)) as any,
        score,
        eventType: data.eventType || null,
        // The team CRM this enquiry lands in (Unsorted when the type is unknown).
        salesTeam: data.salesTeam ?? teamForEventType(data.eventType),
        eventDate: data.eventDate ? new Date(data.eventDate) : null,
        guestCount: data.guestCount || null,
        guestBand: data.guestBand?.band ?? null,
        guestMin: data.guestBand?.min ?? null,
        guestMax: data.guestBand?.max ?? null,
        estimatedValue,
        preferredVenueId: data.venueId || null,
        area: areaInfo.area,
        areaSource: areaInfo.source,
        // A past enquiry keeps its real date and starts no speed-to-lead clock.
        // A past enquiry, or one from a call a rep already handled, starts no
        // speed-to-lead clock.
        firstContactDue: data.historical || data.fromCall ? null : leadSlaDeadline(),
        ...(enquiryAt ? { createdAt: enquiryAt } : {}),
        contactId: contact.id,
        assignedToId,
        assignedAt: assignedToId ? new Date() : null,
        createdById: systemUserId,
      };

      // One external id must become at most one lead, even when a provider
      // delivers it twice at the same moment. This used to be a SERIALIZABLE
      // transaction around an unindexed `description LIKE` scan — and in
      // Postgres that scan makes every concurrent delivery conflict with every
      // other, not just duplicates: 11 of 12 simultaneous deliveries of
      // DIFFERENT leads failed. A transaction-scoped advisory lock on the
      // marker serialises only deliveries of the SAME id, and different ids
      // never wait on each other. The transaction does all its work on its
      // own connection, so holding the lock can't starve the pool. Deadlocks
      // and serialization failures are still retried, as a backstop.
      const createWithMarkerCheck = async () => {
        const marker = externalIdMarker(externalId!);
        for (let attempt = 1; ; attempt++) {
          try {
            return await prisma.$transaction(
              async (tx) => {
                await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${marker}, 0))`;
                const dup = await tx.lead.findFirst({
                  where: { description: { contains: marker }, deletedAt: null },
                  select: { id: true, contactId: true },
                });
                if (dup) return { tag: "existing" as const, row: dup };
                return {
                  tag: "created" as const,
                  row: await tx.lead.create({ data: leadData }),
                };
              },
              { maxWait: 10_000, timeout: 20_000 }
            );
          } catch (e) {
            if (!isSerializationFailure(e) || attempt >= 5) throw e;
            await new Promise((r) => setTimeout(r, 25 * attempt + Math.floor(Math.random() * 50)));
          }
        }
      };
      const hook = data.inLeadTransaction;
      const created = externalId
        ? await createWithMarkerCheck()
        : hook
          ? await prisma.$transaction(
              async (tx) => {
                const row = await tx.lead.create({ data: leadData });
                await hook(tx, { id: row.id, contactId: row.contactId, status: row.status, createdAt: row.createdAt });
                return { tag: "created" as const, row };
              },
              { maxWait: 10_000, timeout: 20_000 }
            )
          : {
              tag: "created" as const,
              row: await prisma.lead.create({ data: leadData }),
            };

      if (created.tag === "existing") {
        return {
          success: true,
          leadId: created.row.id,
          contactId: created.row.contactId,
          deduped: true,
        };
      }
      lead = created.row;
    } catch (txErr) {
      // A serialization conflict means a concurrent delivery for the same
      // externalId won the race — return its row instead of duplicating.
      if (externalId) {
        const winner = await prisma.lead.findFirst({
          where: { description: { contains: externalIdMarker(externalId) }, deletedAt: null },
          select: { id: true, contactId: true },
        });
        if (winner) {
          return {
            success: true,
            leadId: winner.id,
            contactId: winner.contactId,
            deduped: true,
          };
        }
      }
      throw txErr;
    }

    // Who got the lead first. After the commit, never inside the transaction:
    // an error in there would lose the lead. This one cannot throw.
    await tryRecordLeadChange(prisma, {
      leadId: lead.id,
      before: { assignedToId: null },
      after: { assignedToId },
      via: "capture",
    });

    // ---------------- everything below is POST-WRITE ----------------
    // The contact and the lead now exist. Nothing after this point changes what
    // we return, so on the landing-form path it runs after the response.
    const runTail = async () => {
      // First-touch marketing attribution (best-effort; helper swallows errors).
      // Awaited so the campaign linkage isn't dropped on a serverless freeze.
      if (data.attribution) {
        await attachAttributionToLead(lead.id, {
          ...data.attribution,
          source: data.attribution.source || data.source,
        });
      }

      // Log activity
      logActivity({
        action: "CREATE",
        entityType: "lead",
        entityId: lead.id,
        changes: { source: data.source, autoCapture: true },
        userId: assignedToId || "system",
      });

      // Notify the assigned agent on every channel (app + browser push, email,
      // WhatsApp): a lead landing at 9pm must not sit unseen until someone
      // happens to open the CRM — the speed-to-lead SLA on it is 5 minutes.
      if (assignedToId && !data.historical && !data.fromCall) {
        // In-app (+ browser push), email and WhatsApp in one place — see
        // lead-assigned-notify. Awaited inside the deferred tail.
        // Detached: a slow mail server or WhatsApp API must never delay the
        // webhook/form response or the customer's own first response below.
        // Production is a long-lived Node process (pm2), so it completes.
        scheduleLeadsAssignedNotify({
          leadIds: [lead.id],
          assigneeId: assignedToId,
          assignedById: null,
          isNew: true,
          // The catch-all owner gets the in-app notice only (see channels).
          ...(ownerIsFallback ? { channels: { email: false, whatsapp: false } } : {}),
        });
      }

      // A call alone never messages the caller: it may be a vendor or our own
      // staff. The welcome goes when someone marks them as a customer
      // ("Who was this call?", crm/caller-type).
      const holdCustomerMessages = data.holdCustomerMessages === true || isPhoneLead(String(lead.source));

      // Automated Welcome Email to customer if email is provided
      const customerEmail = contact.email || cleanEmail;
      if (customerEmail && !data.historical && !holdCustomerMessages) {
        const welcomeMail = await sendLeadWelcomeEmail(lead.id, customerEmail);
        if (!welcomeMail.sent) {
          console.warn(`[CAPTURE] welcome email not sent: ${welcomeMail.reason}`);
        }
      }

      // Check for auto-welcome config
      try {
        const welcomeConfig = await prisma.autoWelcomeConfig.findUnique({
          where: { leadSource: (data.leadSource ?? mapSource(data.source)) as any },
        });

        if (welcomeConfig?.isEnabled && contact.phone && !data.suppressAutoWelcome && !data.historical && !holdCustomerMessages) {
          // Schedule welcome message (delayed or immediate)
          if (welcomeConfig.delayMinutes === 0) {
            // Awaited, so its inbox row exists before runLeadIntake's instant
            // first response looks for "a WhatsApp already sent". Un-awaited,
            // that check ran first, found nothing, and a second plain-text
            // message was attempted for the same enquiry (WhatsApp rejects
            // plain text to someone who has not written in, yet it was
            // recorded as sent). The first response already awaits one
            // WhatsApp call on this same path, so this adds no new kind of
            // wait: one awaited send before, one awaited send now. It never
            // throws.
            await sendWelcomeWhatsApp(
              contact.phone,
              welcomeConfig.templateName,
              welcomeGreetingName(firstName),
              contact.id
            );
          } else {
            // For delayed messages, create a scheduled task
            const sendAt = new Date(Date.now() + welcomeConfig.delayMinutes * 60 * 1000);
            // (Not for a call lead: a "send the welcome" task is a staff
            // reminder, and nobody is reminded about a call a rep handled.)
            if (!data.fromCall) await prisma.task.create({
              data: {
                title: `Send welcome message to ${firstName} ${lastName}`,
                description: `Auto-welcome via template: ${welcomeConfig.templateName}`,
                dueDate: sendAt,
                priority: "HIGH",
                status: "TODO",
                assigneeId: assignedToId || (await getDefaultLeadOwnerId()) || (await getSystemUserId()),
                creatorId: await getSystemUserId(),
              },
            });
          }
        }
      } catch {
        // Welcome message is optional; don't fail the lead capture
      }

      // Intake: instant email auto-reply (via LEAD_CREATED workflows) + the
      // "call now" task + auto-enrolment into matching nurture cadences.
      // Not for a past enquiry: those all speak to the customer as if they
      // had just written in.
      if (!data.historical) await runLeadIntake({
        lead: {
          id: lead.id,
          contactId: contact.id,
          source: lead.source,
          eventType: lead.eventType,
          status: lead.status,
          guestCount: lead.guestCount,
          score: lead.score,
          estimatedValue: estimatedValue,
          area: areaInfo.area,
        },
        triggeredByUserId: assignedToId ?? undefined,
        fromCall: data.fromCall === true,
        ownerIsFallback,
        holdCustomerMessages,
      });

      // Message-intent classification on the first-touch inbound message so a
      // brand-new READY_TO_BUY lead also boosts + pings. Best-effort, never blocks.
      // (A past enquiry pings nobody.)
      // Not for a call lead either: a READY_TO_BUY result pings the rep, who
      // has just spoken to them.
      if (!data.historical && !data.fromCall && data.message && data.message.trim().length > 0) {
        try {
          // Also not awaited: this calls an AI provider to classify the
          // enquiry's intent. Useful, entirely optional, and absolutely not
          // something a customer should wait on to be told their message was
          // received.
          const { stampMessageIntent } = await import("@/lib/ai/intent-stamp");
          void stampMessageIntent({
            text: data.message,
            leadId: lead.id,
            contactId: contact.id,
          }).catch((e) => console.error("[CAPTURE] intent stamp failed", e));
        } catch (e) {
          console.error("[LeadCapture] intent-stamp error:", e);
        }
      }

      // Referral-code ingestion for non-portal inbound channels (WhatsApp webhook
      // / generic API). The public portal path calls recordReferralIngestion
      // directly; this covers the other channels. Wrapped so it never blocks capture.
      try {
        const referralCode =
          (typeof data.customFields?.referralCode === "string"
            ? data.customFields.referralCode
            : undefined) ??
          (data.source.toLowerCase() === "referral" &&
          typeof data.customFields?.code === "string"
            ? data.customFields.code
            : undefined);

        if (referralCode) {
          const { resolveReferralPartnerByCode, recordReferralIngestion } =
            await import("@/lib/referral/ingest");
          const partner = await resolveReferralPartnerByCode(referralCode);
          if (partner) {
            await recordReferralIngestion({
              partnerId: partner.id,
              leadId: lead.id,
              contactId: contact.id,
              prospectName: data.name,
              prospectPhone: cleanPhone ?? null,
              prospectEmail: cleanEmail ?? null,
              eventType: data.eventType ?? null,
              eventDate: data.eventDate ? new Date(data.eventDate) : null,
              guestCount: data.guestCount ?? null,
              message: data.message ?? null,
            });
          }
        }
      } catch (e) {
        console.error("[LeadCapture] referral-ingestion error:", e);
      }
    };

    if (data.deferTail) {
      scheduleAfterResponse(runTail);
    } else {
      await runTail();
    }

    // Mirror the new lead into whichever WhatsApp provider is active, so the
    // number is addressable and a reply threads against a named contact.
    // Fire-and-forget — a provider outage must never fail lead capture.
    void syncLeadToWhatsAppProvider("lead.created", {
      id: lead.id,
      name: `${firstName} ${lastName}`.trim() || data.name,
      phone: contact.phone || data.phone || "",
      email: contact.email,
      source: data.source,
      stage: lead.status,
      value: estimatedValue ?? undefined,
      currency: "INR",
    }).catch(() => {});

    // Queue the new lead for CallVibe when "Push new leads automatically" is on.
    // Runs after the response and never throws — CallVibe can't fail a capture.
    scheduleAutoPushToCallVibe(contact.id);

    return { success: true, leadId: lead.id, contactId: contact.id };
  } catch (error) {
    console.error("[LeadCapture] Error:", error);
    return { success: false, error: "Failed to capture lead" };
  }
}

/**
 * Map string source to LeadSource enum value
 */
function mapSource(source: string): string {
  const sourceMap: Record<string, string> = {
    facebook: "FACEBOOK_ADS",
    facebook_ads: "FACEBOOK_ADS",
    // Instagram lead ads (Meta sends platform "ig"). This key was missing, so
    // every Instagram lead was filed as OTHER — 105 of the first 134 imported.
    instagram: "INSTAGRAM",
    google: "GOOGLE_ADS",
    google_ads: "GOOGLE_ADS",
    indiamart: "INDIAMART",
    justdial: "JUSTDIAL",
    website: "WEBSITE",
    referral: "REFERRAL",
    social_media: "SOCIAL_MEDIA",
    whatsapp: "SOCIAL_MEDIA",
    walk_in: "WALK_IN",
    phone: "PHONE_INQUIRY",
    email: "EMAIL",
  };
  return sourceMap[source.toLowerCase()] || "OTHER";
}

/**
 * Get system user ID (first SUPER_ADMIN or ADMIN)
 */
/**
 * The fallback owner for anything that arrives without one.
 *
 * MEMOISED, because a single capture called this FOUR times and each call was
 * its own database round-trip for a value that cannot change mid-request. On a
 * serverless function talking to a remote Postgres, a round-trip is
 * hundreds of milliseconds — so this alone was costing over a second of the
 * time a customer spent staring at a spinner.
 *
 * The cache lives for the lifetime of the process, which on serverless is one
 * warm instance. A newly-promoted admin is picked up when the instance
 * recycles; the value is "which admin owns orphans", not something that needs
 * to be correct to the second. An empty result is NOT cached, so a genuine
 * lookup failure retries rather than sticking.
 */
let systemUserIdCache: string | null = null;

export async function getSystemUserId(): Promise<string> {
  if (systemUserIdCache) return systemUserIdCache;
  const admin = await prisma.user.findFirst({
    where: { role: { in: ["SUPER_ADMIN", "ADMIN"] }, isActive: true },
    select: { id: true },
  });
  const id = admin?.id || "";
  if (id) systemUserIdCache = id;
  return id;
}

/**
 * Send a WhatsApp welcome message via the Meta Cloud API.
 *
 * Strategy: if `templateName` is set to a real WhatsApp template name, send
 * as a template (preferred for outside the 24-hour customer service window).
 * Falls back to a plain-text message when only `firstName` is available.
 *
 * Logs the outbound to `WhatsAppMessage` so the message shows up in the
 * unified inbox just like a manually-sent message.
 */
export async function sendWelcomeWhatsApp(
  phone: string,
  templateName: string,
  firstName: string,
  contactId?: string
): Promise<{ sent: boolean; messageId: string | null; error: string | null }> {
  try {
    const template = templateName?.trim() || "";
    // What the customer actually reads. For a template that is the approved
    // body with the name filled in, so the inbox shows the real message and
    // not a paraphrase of it.
    const approvedBody = template
      ? (WHATSAPP_TEMPLATES as readonly { name: string; body?: string }[]).find((t) => t.name === template)?.body
      : undefined;
    const text = template
      ? approvedBody
        ? approvedBody.replace("{{1}}", firstName)
        : `Hi ${firstName}, thanks for reaching out to Veloria Grand. ` +
          `One of our event consultants will be in touch shortly. ` +
          `For urgent queries, reply to this message.`
      : `Hi ${firstName}, thanks for getting in touch with Veloria Grand!`;

    const result = await sendWhatsApp({
      to: phone,
      template: template || undefined,
      message: text,
      params: { name: firstName },
    });

    // Mirror to WhatsAppMessage log if we know the contact
    if (contactId) {
      try {
        await prisma.whatsAppMessage.create({
          data: {
            direction: "OUTBOUND",
            content: text,
            // Without this every report counted the welcome template as never
            // sent: the row looked like plain text.
            templateName: template || null,
            status: result.success ? "SENT" : "FAILED",
            whatsappId: result.messageId || null,
            failureReason: result.success ? null : formatWhatsAppFailure(result.error),
            contactId,
          },
        });
      } catch {
        // Logging failure must not block the welcome flow
      }
    }

    if (!result.success) {
      console.error(`[AutoWelcome] Failed to send to ${phone}:`, result.error);
    }
    return {
      sent: result.success,
      messageId: result.messageId || null,
      error: result.success ? null : formatWhatsAppFailure(result.error),
    };
  } catch (error) {
    console.error("[AutoWelcome] Failed to send WhatsApp:", error);
    return { sent: false, messageId: null, error: "The WhatsApp could not be sent." };
  }
}
