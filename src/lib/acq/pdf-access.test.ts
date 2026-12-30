import { describe, expect, it, vi } from "vitest";
import { hasPermission } from "@/lib/permissions";
import {
  BD_PDF_STAFF_PERMISSION,
  BD_SHARE_TOKEN_TTL_DAYS,
  bdShareTokenExpiry,
  decideContractPdfAccess,
  decideProjectionPdfAccess,
  generateBdShareToken,
  matchesLiveShareToken,
  shareTokenParam,
  staffMayReadBdDocuments,
  type ContractPdfAccessInput,
  type ProjectionPdfAccessInput,
} from "./pdf-access";

// These pin what each role holds when BD CRM is open to its team. While
// BD_CRM_ADMINS_ONLY is on, only admins get in (bd-admins-only.test.ts); this
// file keeps the rules that switching it off gives back.
vi.mock("@/config/feature-flags", async (original) => ({
  ...(await original<typeof import("@/config/feature-flags")>()),
  BD_CRM_ADMINS_ONLY: false,
}));

// ============================================================
// Who may open the BD owner printouts. Pure: no database, no session.
// ============================================================

const NOW = new Date("2030-01-10T06:00:00.000Z");
const TOKEN = "Zq4mVb7nT1xR9sK2pL6wYc3d"; // base64url, the shape generateBdShareToken() issues
const LIVE = { token: TOKEN, expiresAt: new Date("2030-02-01T00:00:00.000Z") };

// A role that holds owners:read by default, and one that does not.
const WITH = "BD_EXECUTIVE";
const WITHOUT = "SALES_EXEC"; // Sales CRM is a separate pipeline from BD

const projection = (over: Partial<ProjectionPdfAccessInput> = {}): ProjectionPdfAccessInput => ({
  viewer: null,
  token: null,
  shared: { token: null, expiresAt: null },
  status: "SENT",
  hasSnapshot: true,
  now: NOW,
  ...over,
});

const contract = (over: Partial<ContractPdfAccessInput> = {}): ContractPdfAccessInput => ({
  viewer: null,
  token: null,
  shared: { token: null, expiresAt: null },
  status: "SIGNED",
  now: NOW,
  ...over,
});

describe("staffMayReadBdDocuments — resolved like middleware.ts", () => {
  it("uses owners:read, the permission the team's /bd pages need", () => {
    expect(BD_PDF_STAFF_PERMISSION).toBe("owners:read");
    expect(hasPermission(WITH, "owners:read")).toBe(true);
    expect(hasPermission(WITHOUT, "owners:read")).toBe(false);
  });

  it("lets in every role that can already open a /bd page", () => {
    for (const role of ["BD_EXECUTIVE", "BD_HEAD", "LEGAL", "OPERATIONS", "OPERATIONS_HEAD", "PROJECTS_EXEC", "PROJECTS_HEAD"]) {
      expect(staffMayReadBdDocuments({ role })).toBe(true);
    }
  });

  it("always lets SUPER_ADMIN and ADMIN in, whatever their session carries", () => {
    for (const role of ["SUPER_ADMIN", "ADMIN"]) {
      expect(staffMayReadBdDocuments({ role, perms: ["*"] })).toBe(true);
      expect(staffMayReadBdDocuments({ role })).toBe(true);
      expect(staffMayReadBdDocuments({ role, perms: [] })).toBe(true);
    }
  });

  it("follows the session's effective permissions when it carries them, in both directions", () => {
    expect(staffMayReadBdDocuments({ role: WITH, perms: [] })).toBe(false);
    expect(staffMayReadBdDocuments({ role: WITH, perms: ["leads:read"] })).toBe(false);
    expect(staffMayReadBdDocuments({ role: WITHOUT, perms: ["owners:read"] })).toBe(true);
  });

  it("falls back to the role's defaults when the session carries none", () => {
    expect(staffMayReadBdDocuments({ role: WITH })).toBe(true);
    expect(staffMayReadBdDocuments({ role: WITH, perms: null })).toBe(true);
    expect(staffMayReadBdDocuments({ role: WITHOUT })).toBe(false);
  });

  it("never treats a customer or vendor login, or a missing role, as staff", () => {
    expect(staffMayReadBdDocuments({ role: "CLIENT", perms: ["owners:read"] })).toBe(false);
    expect(staffMayReadBdDocuments({ role: "VENDOR", perms: ["owners:read"] })).toBe(false);
    expect(staffMayReadBdDocuments({ role: null, perms: ["owners:read"] })).toBe(false);
    expect(staffMayReadBdDocuments({ role: undefined })).toBe(false);
    expect(staffMayReadBdDocuments(null)).toBe(false);
  });
});

describe("share tokens", () => {
  it("mints an unguessable base64url token that its own shape check accepts", () => {
    const a = generateBdShareToken();
    const b = generateBdShareToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a).not.toBe(b);
    expect(shareTokenParam(a)).toBe(a);
  });

  it("expires a freshly minted token 90 days out", () => {
    expect(BD_SHARE_TOKEN_TTL_DAYS).toBe(90);
    expect(bdShareTokenExpiry(NOW).toISOString()).toBe("2030-04-10T06:00:00.000Z");
  });

  it("ignores a ?token= that isn't shaped like one we issue", () => {
    for (const odd of ["", "   ", "short", "has spaces in it 12345678", "abc/def+ghi=jkl000000000", "x".repeat(129)]) {
      expect(shareTokenParam(odd)).toBeNull();
    }
    expect(shareTokenParam(null)).toBeNull();
    expect(shareTokenParam(undefined)).toBeNull();
    expect(shareTokenParam(` ${TOKEN} `)).toBe(TOKEN);
  });

  it("matches the document's own live token", () => {
    expect(matchesLiveShareToken(TOKEN, LIVE, NOW)).toBe(true);
    expect(matchesLiveShareToken(` ${TOKEN} `, LIVE, NOW)).toBe(true);
    expect(matchesLiveShareToken(TOKEN, { token: TOKEN, expiresAt: null }, NOW)).toBe(true);
  });

  it("refuses a wrong token, a prefix, a suffix, and a document with no token minted", () => {
    expect(matchesLiveShareToken("Wrong000000000000000000x", LIVE, NOW)).toBe(false);
    expect(matchesLiveShareToken(TOKEN.slice(0, 20), LIVE, NOW)).toBe(false);
    expect(matchesLiveShareToken(`${TOKEN}x`, LIVE, NOW)).toBe(false);
    expect(matchesLiveShareToken(TOKEN, { token: null, expiresAt: null }, NOW)).toBe(false);
    expect(matchesLiveShareToken(null, LIVE, NOW)).toBe(false);
  });

  it("stops working once the link has expired", () => {
    const lapsed = { token: TOKEN, expiresAt: new Date(NOW.getTime() - 1) };
    expect(matchesLiveShareToken(TOKEN, lapsed, NOW)).toBe(false);
    // The instant it expires is still inside the window; a millisecond later is not.
    expect(matchesLiveShareToken(TOKEN, { token: TOKEN, expiresAt: NOW }, NOW)).toBe(true);
    expect(matchesLiveShareToken(TOKEN, { token: TOKEN, expiresAt: NOW }, new Date(NOW.getTime() + 1))).toBe(false);
  });

  it("ignores a malformed token even when the stored value is byte-identical to it", () => {
    for (const odd of ["short", "abc/def+ghi=jkl000000000"]) {
      expect(matchesLiveShareToken(odd, { token: odd, expiresAt: null }, NOW)).toBe(false);
    }
  });
});

describe("decideProjectionPdfAccess", () => {
  it("refuses a visitor who has only the projection id", () => {
    expect(decideProjectionPdfAccess(projection())).toEqual({ allowed: false, reason: "NOT_ALLOWED" });
  });

  it("opens for staff and for the owner's live link", () => {
    expect(decideProjectionPdfAccess(projection({ viewer: { role: WITH } }))).toEqual({ allowed: true, via: "STAFF" });
    expect(decideProjectionPdfAccess(projection({ viewer: { role: "ADMIN", perms: ["*"] } }))).toEqual({ allowed: true, via: "STAFF" });
    expect(decideProjectionPdfAccess(projection({ token: TOKEN, shared: LIVE }))).toEqual({ allowed: true, via: "SHARE_LINK" });
  });

  it("refuses a staff-less viewer with a wrong, expired or absent token", () => {
    expect(decideProjectionPdfAccess(projection({ viewer: { role: WITHOUT } })).allowed).toBe(false);
    expect(decideProjectionPdfAccess(projection({ token: "Wrong000000000000000000x", shared: LIVE })).allowed).toBe(false);
    expect(decideProjectionPdfAccess(projection({ token: TOKEN, shared: { token: TOKEN, expiresAt: new Date(NOW.getTime() - 1) } })).allowed).toBe(false);
    expect(decideProjectionPdfAccess(projection({ token: TOKEN, shared: { token: null, expiresAt: null } })).allowed).toBe(false);
  });

  it("serves only the frozen, approved grid — never a draft or an unapproved one", () => {
    const staff = { role: WITH };
    for (const status of ["DRAFT", "PENDING_APPROVAL", "REJECTED"]) {
      expect(decideProjectionPdfAccess(projection({ viewer: staff, status }))).toEqual({ allowed: false, reason: "NOT_FINALIZED" });
    }
    expect(decideProjectionPdfAccess(projection({ viewer: staff, hasSnapshot: false }))).toEqual({ allowed: false, reason: "NOT_FINALIZED" });
    for (const status of ["APPROVED", "SENT"]) {
      expect(decideProjectionPdfAccess(projection({ viewer: staff, status })).allowed).toBe(true);
    }
  });

  it("tells a stranger nothing about the projection's state — every refusal is NOT_ALLOWED", () => {
    for (const status of ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "REJECTED"]) {
      for (const hasSnapshot of [true, false]) {
        expect(decideProjectionPdfAccess(projection({ status, hasSnapshot }))).toEqual({ allowed: false, reason: "NOT_ALLOWED" });
      }
    }
  });
});

describe("decideContractPdfAccess", () => {
  it("refuses a visitor who has only the contract id, in every state", () => {
    for (const status of ["DRAFT", "APPROVED", "NEGOTIATED", "SIGNED", "ACTIVE", "TERMINATED"]) {
      expect(decideContractPdfAccess(contract({ status }))).toEqual({ allowed: false, reason: "NOT_ALLOWED" });
    }
  });

  it("no longer serves a SENT or SIGNED agreement to anyone holding the id", () => {
    // The defect this replaces: esignStatus SENT / status SIGNED opened the
    // agreement — owner PII and commercials — to an unauthenticated stranger.
    expect(decideContractPdfAccess(contract({ status: "SIGNED" })).allowed).toBe(false);
    expect(decideContractPdfAccess(contract({ status: "ACTIVE" })).allowed).toBe(false);
  });

  it("opens for staff in any state, since the BD team authors it", () => {
    for (const status of ["DRAFT", "APPROVED", "NEGOTIATED", "SIGNED", "ACTIVE", "TERMINATED"]) {
      expect(decideContractPdfAccess(contract({ viewer: { role: WITH }, status }))).toEqual({ allowed: true, via: "STAFF" });
    }
  });

  it("opens for the owner's live link while the agreement is still theirs to read", () => {
    for (const status of ["APPROVED", "NEGOTIATED", "SIGNED", "ACTIVE"]) {
      expect(decideContractPdfAccess(contract({ token: TOKEN, shared: LIVE, status }))).toEqual({ allowed: true, via: "SHARE_LINK" });
    }
  });

  it("closes the owner's link when the contract goes back to authoring or ends", () => {
    for (const status of ["DRAFT", "TERMINATED"]) {
      expect(decideContractPdfAccess(contract({ token: TOKEN, shared: LIVE, status }))).toEqual({ allowed: false, reason: "NOT_ALLOWED" });
    }
  });

  it("refuses a wrong or expired owner link", () => {
    expect(decideContractPdfAccess(contract({ token: `${TOKEN}x`, shared: LIVE })).allowed).toBe(false);
    const lapsed = { token: TOKEN, expiresAt: new Date(NOW.getTime() - 1) };
    expect(decideContractPdfAccess(contract({ token: TOKEN, shared: lapsed })).allowed).toBe(false);
  });

  it("does not let one document's token open another's", () => {
    const other = { token: generateBdShareToken(), expiresAt: LIVE.expiresAt };
    expect(decideContractPdfAccess(contract({ token: TOKEN, shared: other })).allowed).toBe(false);
    expect(decideProjectionPdfAccess(projection({ token: TOKEN, shared: other })).allowed).toBe(false);
  });
});
