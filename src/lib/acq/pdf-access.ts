// ============================================================
// Who may open a BD owner-facing printout:
//   /api/bd/projections/<id>/pdf  — the owner's revenue projection
//   /api/bd/contracts/<id>/pdf    — the management agreement
// ------------------------------------------------------------
// Both documents carry the owner's name, the property and the full
// commercials, so holding the id is not enough. TWO pure decisions, unit-tested
// in pdf-access.test.ts: no database, no session, no clock. Each opens for:
//
//   STAFF       a team login holding owners:read, the permission the team's
//               /bd pages need, resolved the way middleware.ts resolves route
//               permissions: SUPER_ADMIN and ADMIN always; otherwise the
//               effective, override-aware permissions baked into the session
//               (auth.ts), or the role's defaults when the session carries
//               none. Customer and vendor logins are never staff.
//   SHARE_LINK  ?token= equal, compared in CONSTANT TIME, to the shareToken
//               minted on THAT ONE document when a BD user sent it to the
//               owner — still inside its expiry, and only while the document
//               is in a state the owner is meant to go on reading.
//
// Anything else is NOT_ALLOWED, which both routes answer with the very same
// 404 they give an id that does not exist — so a stranger holding a guessed id
// learns nothing about whether it names a real document. The headers and that
// one refusal live here too, so both routes answer identically.
// ============================================================

import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { hasPermission } from "@/lib/permissions";
import { bdCrmClosedTo } from "@/lib/acq/rbac";

/** The permission the team's /bd pages require (ROUTE_PERMISSIONS in src/lib/permissions.ts). */
export const BD_PDF_STAFF_PERMISSION = "owners:read";

/** How long an owner's link stays usable after it is sent. */
export const BD_SHARE_TOKEN_TTL_DAYS = 90;

const ADMIN_ROLES: ReadonlySet<string> = new Set(["SUPER_ADMIN", "ADMIN"]);
/** External logins. Every other role is a team role (middleware.ts INTERNAL_ROLES). */
const EXTERNAL_ROLES: ReadonlySet<string> = new Set(["CLIENT", "VENDOR"]);
/** Share tokens are base64url, as generateShareToken() issues. Anything else is ignored unread. */
const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * A projection may be shown once its grid is frozen and BD Head has approved
 * it — the same two states the route has always rendered.
 */
const PROJECTION_FINALIZED: ReadonlySet<string> = new Set(["APPROVED", "SENT"]);

/**
 * Contract states an owner holding a live link may keep reading. The link is
 * minted while the contract is APPROVED or NEGOTIATED (sendAcqContractToOwner
 * allows no other state) and has to survive signing, so SIGNED and ACTIVE are
 * included. DRAFT is excluded because the contract went BACK to internal
 * authoring, and TERMINATED because the agreement is over.
 */
const CONTRACT_OWNER_READABLE: ReadonlySet<string> = new Set([
  "APPROVED",
  "NEGOTIATED",
  "SIGNED",
  "ACTIVE",
]);

export interface BdPdfViewer {
  role: string | null | undefined;
  /** Effective permissions baked into the session; null/undefined = use the role's defaults. */
  perms?: readonly string[] | null;
}

/** The share token stored on one document, as the route read it. */
export interface BdShareTokenFact {
  token: string | null;
  expiresAt: Date | null;
}

export type BdPdfAccess =
  | { allowed: true; via: "STAFF" | "SHARE_LINK" }
  /**
   * NOT_ALLOWED  this viewer may not see this document — answered with the
   *              same 404 as an unknown id.
   * NOT_FINALIZED the viewer is allowed, but there is nothing approved to
   *              show yet. Only reachable once STAFF or SHARE_LINK passed, so
   *              it tells an outsider nothing.
   */
  | { allowed: false; reason: "NOT_ALLOWED" | "NOT_FINALIZED" };

/** Mint an unguessable owner link token: 24 random bytes → 32 base64url chars (~192 bits). */
export function generateBdShareToken(): string {
  return randomBytes(24).toString("base64url");
}

/** When a token minted `now` stops working. */
export function bdShareTokenExpiry(now: Date): Date {
  return new Date(now.getTime() + BD_SHARE_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}

/** The ?token= value when it has the shape of a token we issue, else null. */
export function shareTokenParam(raw: string | null | undefined): string | null {
  const token = (raw ?? "").trim();
  return SHARE_TOKEN_RE.test(token) ? token : null;
}

/** A team login that may read BD documents, resolved as middleware.ts resolves route permissions. */
export function staffMayReadBdDocuments(viewer: BdPdfViewer | null): boolean {
  if (!viewer?.role || EXTERNAL_ROLES.has(viewer.role)) return false;
  if (ADMIN_ROLES.has(viewer.role)) return true;
  // BD CRM for admins only: an old session's permission list does not open it.
  if (bdCrmClosedTo(viewer.role)) return false;
  const perms = viewer.perms;
  return perms
    ? perms.includes(BD_PDF_STAFF_PERMISSION)
    : hasPermission(viewer.role, BD_PDF_STAFF_PERMISSION);
}

/** Constant-time equality: both sides are hashed to equal-length digests first. */
function sameToken(a: string, b: string): boolean {
  return timingSafeEqual(
    createHash("sha256").update(a, "utf8").digest(),
    createHash("sha256").update(b, "utf8").digest()
  );
}

/**
 * Does the presented ?token= match the one minted on this document, and is that
 * link still live? The comparison runs before the expiry check so a wrong token
 * and an expired one cost the same.
 */
export function matchesLiveShareToken(
  presented: string | null | undefined,
  stored: BdShareTokenFact,
  now: Date
): boolean {
  const token = shareTokenParam(presented);
  if (!token || !stored.token) return false;
  const same = sameToken(token, stored.token);
  const live = !stored.expiresAt || stored.expiresAt.getTime() >= now.getTime();
  return same && live;
}

export interface ProjectionPdfAccessInput {
  /** The signed-in viewer, or null when nobody is (fully) signed in. */
  viewer: BdPdfViewer | null;
  /** The ?token= query value, as received. */
  token: string | null;
  /** The owner link minted on THIS projection. */
  shared: BdShareTokenFact;
  /** AcqProjection.status. */
  status: string;
  /** Is the approved grid frozen on the row (outputsJson)? */
  hasSnapshot: boolean;
  now: Date;
}

export function decideProjectionPdfAccess(input: ProjectionPdfAccessInput): BdPdfAccess {
  const via: "STAFF" | "SHARE_LINK" | null = staffMayReadBdDocuments(input.viewer)
    ? "STAFF"
    : matchesLiveShareToken(input.token, input.shared, input.now)
      ? "SHARE_LINK"
      : null;
  if (!via) return { allowed: false, reason: "NOT_ALLOWED" };

  // Only now, to a viewer we already trust, do we say anything about the
  // document's state. Nothing unapproved is ever rendered: the grid the owner
  // reads is the one BD Head froze.
  if (!input.hasSnapshot || !PROJECTION_FINALIZED.has(input.status)) {
    return { allowed: false, reason: "NOT_FINALIZED" };
  }
  return { allowed: true, via };
}

export interface ContractPdfAccessInput {
  viewer: BdPdfViewer | null;
  token: string | null;
  /** The owner link minted on THIS contract. */
  shared: BdShareTokenFact;
  /** AcqContract.status. */
  status: string;
  now: Date;
}

export function decideContractPdfAccess(input: ContractPdfAccessInput): BdPdfAccess {
  // The BD team authors the agreement, so staff read it in any state.
  if (staffMayReadBdDocuments(input.viewer)) return { allowed: true, via: "STAFF" };

  // The owner reads it only through the link BD sent them, and only while the
  // agreement is still theirs to read.
  if (
    matchesLiveShareToken(input.token, input.shared, input.now) &&
    CONTRACT_OWNER_READABLE.has(input.status)
  ) {
    return { allowed: true, via: "SHARE_LINK" };
  }
  return { allowed: false, reason: "NOT_ALLOWED" };
}

/**
 * On every answer from either route: never cached, never indexed, and a token
 * in the address never leaves in a Referer when the reader clicks away.
 */
export const BD_PDF_PRIVATE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

/**
 * The single answer for "no such document" and for "not yours", so a guessed id
 * reveals nothing. Also used for NOT_FINALIZED — same status, and only a viewer
 * who already passed the access check can ever read the different wording.
 */
export function bdPdfRefusal(message: string): Response {
  return new Response(message, {
    status: 404,
    headers: { ...BD_PDF_PRIVATE_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
  });
}
