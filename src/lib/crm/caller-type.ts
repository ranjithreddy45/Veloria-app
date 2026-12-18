import { PHONE_LEAD_SOURCE } from "./call-lead";

// ============================================================
// "Who was this call?" (owner, 18 Dec 2026).
//
// Every call from a number we don't know becomes a lead, but some callers are
// vendors, our own staff or wrong numbers. So a call lead gets no automatic
// customer message until a person says it was a customer. Pure and
// client-safe; the database side is non-customer-number.ts and
// caller-type.actions.ts.
// ============================================================

export const CALLER_TYPES = ["CUSTOMER", "VENDOR", "STAFF", "OTHER"] as const;
export type CallerType = (typeof CALLER_TYPES)[number];

export const NON_CUSTOMER_TYPES = ["VENDOR", "STAFF", "OTHER"] as const;
export type NonCustomerType = (typeof NON_CUSTOMER_TYPES)[number];

export const CALLER_TYPE_LABEL: Record<CallerType, string> = {
  CUSTOMER: "Customer",
  VENDOR: "Vendor",
  STAFF: "Staff",
  OTHER: "Other",
};

export function isNonCustomerType(v: string | null | undefined): v is NonCustomerType {
  return (NON_CUSTOMER_TYPES as readonly string[]).includes(v ?? "");
}

/** Past these a person is clearly working it as a customer, so nobody is asked. */
const UNDECIDED_STATUSES: ReadonlySet<string> = new Set([
  "NEW",
  "NOT_CONNECTED",
  "CONTACT_NOT_CONNECTED",
  "CONTACTED",
]);

/** A call lead nobody has identified yet: ask who it was, send nothing automatic. */
export function callerUnknown(lead: {
  source?: string | null;
  status?: string | null;
  callerType?: string | null;
}): boolean {
  return (
    lead.source === PHONE_LEAD_SOURCE && !lead.callerType && UNDECIDED_STATUSES.has(String(lead.status ?? ""))
  );
}

/** Prisma filter for callerUnknown(). Use it under NOT to leave those leads out. */
export const CALLER_UNKNOWN_WHERE = {
  source: "PHONE_INQUIRY" as const,
  callerType: null,
  status: { in: ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED"] as ("NEW" | "NOT_CONNECTED" | "CONTACT_NOT_CONNECTED" | "CONTACTED")[] },
};

/**
 * Prisma filter: leads that are NOT marked vendor / staff / other. Spelled with
 * an explicit null branch because SQL's NOT IN drops rows where it is null.
 */
export const NOT_MARKED_NON_CUSTOMER = {
  OR: [{ callerType: null }, { callerType: { notIn: [...NON_CUSTOMER_TYPES] as string[] } }],
};

export const CALLER_UNKNOWN_REASON =
  "Waiting for someone to mark this caller as a customer. No message is sent for a call alone.";

/** How long after the call the welcome still makes sense. */
export const CALLER_WELCOME_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The last 10 digits, or "" when there are fewer. */
export function phoneKey(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}
