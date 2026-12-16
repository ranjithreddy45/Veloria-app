// ============================================================
// Which stored files (/api/files/<key>) a venue-scoped CRM may fetch.
// ------------------------------------------------------------
// The proxy itself is staff-wide and trusts that per-record access was checked
// where the URL was handed out. A CRM must not fetch another venue's files by
// key, so for a venue-scoped viewer the key is tied back to its owner through
// the StoredFile registry (ownerType / ownerId / createdById), and anything
// that cannot be tied to one of the CRM's venues is refused (fail closed).
//
// Pure (no Prisma): the route resolves the returned check against the DB.
// ============================================================

/** Registry row fields this decision needs (StoredFile). */
export interface StoredFileOwner {
  ownerType: string | null;
  ownerId: string | null;
  createdById: string | null;
}

export type ScopedFileDecision =
  | { kind: "allow" }
  | { kind: "deny" }
  /** Allowed when this lead is in the CRM's scope. */
  | { kind: "lead"; leadId: string }
  /** Allowed when this Document row is in the CRM's scope. */
  | { kind: "document"; documentId: string };

/**
 * Company-wide files every staff member is meant to read (the employee
 * handbook). Matched on the key prefix the writer uses.
 */
const STAFF_WIDE_PREFIXES = ["hr/handbook/"] as const;

export function decideScopedFileAccess(
  key: string,
  row: StoredFileOwner | null,
  viewerId: string,
): ScopedFileDecision {
  if (STAFF_WIDE_PREFIXES.some((p) => key.startsWith(p))) return { kind: "allow" };
  // No registry row: nothing ties the file to a venue.
  if (!row) return { kind: "deny" };
  // The CRM's own uploads (its lead photos, its own expense bills).
  if (viewerId && row.createdById === viewerId) return { kind: "allow" };
  if (!row.ownerId) return { kind: "deny" };
  switch (row.ownerType) {
    case "Lead":
      return { kind: "lead", leadId: row.ownerId };
    case "Document":
      return { kind: "document", documentId: row.ownerId };
    default:
      // BD, HR, finance and payout files: not a CRM's work.
      return { kind: "deny" };
  }
}
