import { prisma } from "@/lib/prisma";
import { findStaffByPhone } from "@/lib/whatsapp/staff-phone";
import { phoneKey, isNonCustomerType, type NonCustomerType } from "./caller-type";

// ============================================================
// Is this number known NOT to be a customer?
//
// A number someone marked on a call lead, an active staff member, a saved
// vendor, or a venue owner in the BD pipeline. Used where a CALL would become a
// lead, and only after "do we already hold a lead for them?": a vendor who is
// also a real customer keeps their lead. Web and ad enquiries never ask this.
// ============================================================

export interface NonCustomer {
  kind: NonCustomerType;
  name: string | null;
  matchedBy: "marked" | "staff" | "vendor" | "venue_owner";
}

/** Never throws: if the check fails, the call is treated as a possible customer. */
export async function findNonCustomer(phone: string | null | undefined): Promise<NonCustomer | null> {
  const key = phoneKey(phone);
  if (!key) return null;
  try {
    const marked = await prisma.nonCustomerNumber.findUnique({ where: { phoneKey: key } });
    if (marked && isNonCustomerType(marked.kind)) {
      return { kind: marked.kind, name: marked.name, matchedBy: "marked" };
    }

    const staff = await findStaffByPhone(key);
    if (staff) return { kind: "STAFF", name: staff.name, matchedBy: "staff" };

    // Digits only in SQL, so "98765 43210" and "+91-98765-43210" both match.
    const [vendor] = await prisma.$queryRaw<{ name: string }[]>`
      SELECT "name" FROM "Vendor"
      WHERE right(regexp_replace(coalesce("phone", ''), '\\D', '', 'g'), 10) = ${key}::text
      LIMIT 1`;
    if (vendor) return { kind: "VENDOR", name: vendor.name, matchedBy: "vendor" };

    const [owner] = await prisma.$queryRaw<{ name: string }[]>`
      SELECT "ownerName" AS "name" FROM "AcqLead"
      WHERE "deletedAt" IS NULL
        AND (right(regexp_replace(coalesce("mobilePrimary", ''), '\\D', '', 'g'), 10) = ${key}::text
          OR right(regexp_replace(coalesce("mobileAlternate", ''), '\\D', '', 'g'), 10) = ${key}::text)
      LIMIT 1`;
    if (owner) return { kind: "OTHER", name: owner.name, matchedBy: "venue_owner" };
    return null;
  } catch (e) {
    console.error("[findNonCustomer] check failed:", e);
    return null;
  }
}
