// ============================================================
// How a lead's name reads in the list and on the board. DISPLAY ONLY: nothing
// here is ever written back, and the stored title stays exactly as it is (the
// list row keeps it as a tooltip; the lead page heading uses the same cleaned
// name so the list and the page agree).
//
// Ad and form webhooks title a new lead "<channel> Lead — <who>":
// "google_ads Lead — Ashitha K", "WEBSITE Lead — Michelle",
// "whatsapp Lead — 919071472192". In a list that reads as a broken template,
// and the useful part (the person) sits after the dash. So for that pattern the
// row leads with the person, and the channel stays in the Source column where
// it already is.
// ============================================================

/** "<words or snake_case> Lead — <rest>". Em dash, en dash or a spaced hyphen. */
export const AUTO_LEAD_TITLE = /^[A-Za-z_ ]+ Lead\s+[—–-]\s+(.+)$/i;

export interface LeadDisplayInput {
  title: string;
  contactName?: string | null;
  eventType?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface LeadDisplay {
  /** The row's first line. */
  primary: string;
  /**
   * The person, when it adds something the first line doesn't already say.
   * Null when it would only repeat `primary`.
   */
  secondaryName: string | null;
  /** Occasion / event type, trimmed; null when blank. */
  eventType: string | null;
  /** True when the stored title was the auto-generated "<channel> Lead — …". */
  isAuto: boolean;
}

function clean(v: string | null | undefined): string {
  return (v ?? "").replace(/\s+/g, " ").trim();
}

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function leadDisplay(input: LeadDisplayInput): LeadDisplay {
  const title = clean(input.title);
  const name = clean(input.contactName);
  const eventType = clean(input.eventType) || null;
  const match = AUTO_LEAD_TITLE.exec(title);

  if (!match) {
    return {
      primary: title || name || "Untitled lead",
      secondaryName: name && !same(name, title) ? name : null,
      eventType,
      isAuto: false,
    };
  }

  const primary = clean(match[1]) || name || title;
  let secondaryName: string | null = name && !same(name, primary) ? name : null;
  // Nothing else to say on the second line: fall back to a way to reach them,
  // so the row never loses its link to the contact.
  if (!secondaryName && !eventType) {
    const phone = clean(input.phone);
    const email = clean(input.email);
    const digits = (s: string) => s.replace(/\D/g, "");
    if (phone && digits(phone) !== digits(primary)) secondaryName = phone;
    else if (email && !same(email, primary)) secondaryName = email;
  }
  return { primary, secondaryName, eventType, isAuto: true };
}
