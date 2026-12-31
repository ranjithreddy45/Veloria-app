import { NON_CUSTOMER_TYPES } from "@/lib/crm/caller-type";
import { PHONE_LEAD_SOURCE } from "@/lib/crm/call-lead";

// ============================================================
// Who gets "sorry we missed your call" (owner, 23 Dec 2026): only people we
// already know are customers. A caller nobody has identified may be a vendor
// or our own staff, so they get nothing (the "Who was this call?" rule, 18 Dec).
// Pure, no database.
// ============================================================

/** Reply only while it still makes sense. CallVibe reports a missed call ~8 minutes late, sometimes hours. */
export const REPLY_WITHIN_MS = 60 * 60 * 1000;
/**
 * Give the team this long to ring back first (owner, 28 Dec 2026). CallVibe
 * reports our own call back late too, so an instant message went to someone we
 * had already called 22 seconds after they rang.
 */
export const REPLY_WAIT_MS = 10 * 60 * 1000;
/** One reply per number per this long, however often they ring. */
export const REPLY_ONCE_EVERY_MS = 24 * 60 * 60 * 1000;

export const MISSED_DISPOSITIONS = ["NO_ANSWER", "BUSY", "VOICEMAIL"] as const;

/** Past these a person worked the call lead as a real customer. */
const WORKED_AS_CUSTOMER: ReadonlySet<string> = new Set(["QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON"]);

export interface KnownLead {
  source: string;
  status: string;
  callerType: string | null;
}

/**
 * `leads` are the contact's leads that are not deleted (hidden ones never
 * count). Known = they enquired themselves (website, ad, WhatsApp, ...), or
 * someone marked the caller Customer, or qualified them.
 */
export function isKnownCustomer(leads: readonly KnownLead[]): boolean {
  if (leads.some((l) => (NON_CUSTOMER_TYPES as readonly string[]).includes(l.callerType ?? ""))) return false;
  return leads.some(
    (l) => l.source !== PHONE_LEAD_SOURCE || l.callerType === "CUSTOMER" || WORKED_AS_CUSTOMER.has(l.status),
  );
}
