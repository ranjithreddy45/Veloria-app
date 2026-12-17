import { z } from "zod";

// ============================================================
// Lead Source Enum Values (matching Prisma LeadSource)
// ============================================================

const leadSourceValues = [
  "WEBSITE",
  "REFERRAL",
  "SOCIAL_MEDIA",
  "WALK_IN",
  "PHONE_INQUIRY",
  "EMAIL",
  "EVENT",
  "PARTNER",
  "ADVERTISEMENT",
  "FACEBOOK_ADS",
  "GOOGLE_ADS",
  "INDIAMART",
  "JUSTDIAL",
  "WEDMEGOOD",
  "INSTAGRAM",
  "WHATSAPP",
  "OTHER",
] as const;

// ============================================================
// Lead Schema
// ============================================================

export const leadSchema = z.object({
  title: z
    .string()
    .min(1, "Title is required")
    .max(200, "Title must be at most 200 characters"),
  contactId: z.string().min(1, "Contact is required"),
  source: z.enum(leadSourceValues).default("WEBSITE"),
  eventType: z
    .string()
    .max(100, "Event type must be at most 100 characters")
    .optional()
    .or(z.literal("")),
  eventDate: z.coerce
    .date()
    .refine(
      (d) => {
        // Event date can't be in the past — compare on the calendar day in the
        // server's TZ so "today" is always valid regardless of time-of-day (S-5/S-6).
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        return d.getTime() >= today.getTime();
      },
      { message: "Event date cannot be in the past." }
    )
    .optional()
    .nullable(),
  guestCount: z
    .number()
    .int("Guest count must be a whole number")
    .min(1, "Guest count must be at least 1")
    .optional()
    .nullable(),
  estimatedValue: z
    .number()
    .min(0, "Estimated value cannot be negative")
    .optional()
    .nullable(),
  // Venue-specific inquiry fields (spec §3.1)
  preferredVenueId: z.string().optional().or(z.literal("")),
  /** Where in Bengaluru: a key from crm/areas (LEAD_AREAS or a team-added "C:" area), "" = not known. */
  area: z.string().max(60).optional().or(z.literal("")),
  assignedToId: z.string().optional().or(z.literal("")),
  slot: z.enum(["Lunch", "Dinner"]).optional().or(z.literal("")),
  // Preferred food option (kept as a string so existing values never break).
  vegNonVeg: z.string().max(50).optional().or(z.literal("")),
  perPlateBudget: z
    .number()
    .positive("Per-plate budget must be positive")
    .optional()
    .nullable(),
  description: z
    .string()
    .max(5000, "Description must be at most 5000 characters")
    .optional()
    .or(z.literal("")),
});

export type LeadInput = z.infer<typeof leadSchema>;

// ============================================================
// Edit schema — the Edit Lead form.
// ------------------------------------------------------------
// "Not in the past" is a rule for NEW leads. Every lead's event date passes
// eventually, and an old or imported lead still has to be editable (owner,
// notes, phone…) without faking a future date. The server's updateLead keeps
// its own guard (no event date before the lead was created).
// Slot is free text here so an imported value ("Full day", "Evening") never
// blocks a save; the form still only offers Lunch / Dinner.
// ============================================================

export const leadEditSchema = leadSchema.extend({
  eventDate: z.coerce.date().optional().nullable(),
  slot: z.string().max(50).optional().or(z.literal("")),
});

/** Canonical form slot for a stored value: "lunch"/"afternoon" → Lunch,
 *  "dinner"/"evening" → Dinner, anything else kept as stored (trimmed). */
export function normalizeLeadSlot(slot: string | null | undefined): string {
  const raw = (slot ?? "").trim();
  const v = raw.toLowerCase();
  if (v === "lunch" || v === "afternoon") return "Lunch";
  if (v === "dinner" || v === "evening") return "Dinner";
  return raw;
}
