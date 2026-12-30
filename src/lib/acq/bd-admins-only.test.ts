import { describe, expect, it } from "vitest";

import { BD_CRM_ADMINS_ONLY } from "@/config/feature-flags";
import { acqCan, acqHasAnyAccess, acqMatrixForDisplay, bdCrmClosedTo, isBdCrmPath, isBdCrmPermission } from "@/lib/acq/rbac";
import { staffMayReadBdDocuments } from "@/lib/acq/pdf-access";
import { claimsAllow } from "@/lib/permission-claims";
import { ROLE_PERMISSIONS, getUserPermissions, hasPermission, routePermission } from "@/lib/permissions";
import { INTERNAL_ROLES } from "@/lib/roles";

// BD CRM for admins only (owner, 30 Dec 2026: "Disable BD CRM to everyone
// except to admins"). These hold while BD_CRM_ADMINS_ONLY is true; switching
// it off is a decision, and this file is where that decision shows up.
const ADMINS = ["SUPER_ADMIN", "ADMIN"];
const OTHERS = Object.keys(ROLE_PERMISSIONS).filter((r) => !ADMINS.includes(r));
const BD_ACTIONS = acqMatrixForDisplay().map((row) => row.action);

describe("BD CRM is for admins only", () => {
  it("is switched on", () => {
    expect(BD_CRM_ADMINS_ONLY).toBe(true);
  });

  it("covers every team role", () => {
    for (const role of INTERNAL_ROLES) expect(Object.keys(ROLE_PERMISSIONS)).toContain(role);
    expect(OTHERS).toEqual(expect.arrayContaining(["BD_EXECUTIVE", "BD_HEAD", "OPERATIONS", "LEGAL", "SALES_HEAD"]));
  });

  it("leaves admins everything", () => {
    for (const role of ADMINS) {
      expect(bdCrmClosedTo(role)).toBe(false);
      expect(acqHasAnyAccess(role)).toBe(true);
      for (const action of BD_ACTIONS) expect(acqCan(role, action)).toBe(true);
      for (const p of ["owners:read", "owners:create", "owners:update", "owners:delete"]) expect(hasPermission(role, p)).toBe(true);
      expect(claimsAllow(role, null, "owners:read")).toBe(true);
      expect(staffMayReadBdDocuments({ role })).toBe(true);
    }
  });

  it("gives no other role a BD permission, action or document", () => {
    for (const role of OTHERS) {
      expect(bdCrmClosedTo(role), role).toBe(true);
      expect(getUserPermissions(role).filter(isBdCrmPermission), role).toEqual([]);
      expect(acqHasAnyAccess(role), role).toBe(false);
      for (const action of BD_ACTIONS) expect(acqCan(role, action), `${role} ${action}`).toBe(false);
      expect(staffMayReadBdDocuments({ role }), role).toBe(false);
    }
    expect(bdCrmClosedTo(null)).toBe(true);
    expect(acqCan(undefined, "lead:write")).toBe(false);
  });

  it("is not opened by an old session's list or by a role override", () => {
    for (const role of ["BD_HEAD", "BD_EXECUTIVE", "OPERATIONS", "SALES_EXEC"]) {
      expect(claimsAllow(role, { perms: ["owners:read", "dashboard:read"] }, "owners:read"), role).toBe(false);
      expect(claimsAllow(role, { permsAdd: ["owners:read"] }, "owners:read"), role).toBe(false);
      expect(staffMayReadBdDocuments({ role, perms: ["owners:read"] }), role).toBe(false);
    }
    // Everything else in those claims still counts.
    expect(claimsAllow("BD_HEAD", { perms: ["owners:read", "dashboard:read"] }, "dashboard:read")).toBe(true);
    expect(claimsAllow("OPERATIONS", { permsAdd: ["leads:read"] }, "leads:read")).toBe(true);
  });

  it("leaves the rest of each role as it was", () => {
    expect(hasPermission("BD_EXECUTIVE", "dashboard:read")).toBe(true);
    expect(hasPermission("BD_EXECUTIVE", "performance:read")).toBe(true);
    expect(hasPermission("BD_HEAD", "dashboard:read")).toBe(true);
    expect(hasPermission("OPERATIONS", "dashboard:read")).toBe(true);
    // Inviting venue-owner logins is a different thing and is not touched.
    expect(isBdCrmPermission("venue-owners:manage")).toBe(false);
    expect(hasPermission("ADMIN", "venue-owners:manage")).toBe(true);
  });

  it("knows a BD address from its neighbours", () => {
    for (const path of ["/bd", "/bd/leads", "/bd/deals/abc", "/owners", "/owners/abc/edit", "/api/bd/contracts/abc/pdf"]) {
      expect(isBdCrmPath(path), path).toBe(true);
      if (!path.startsWith("/api")) expect(routePermission(path), path).toBe("owners:read");
    }
    for (const path of ["/bdx", "/bookings", "/settings/venue-owners", "/settings/bd-config", "/venue-portal", "/ownership", "/leads"]) {
      expect(isBdCrmPath(path), path).toBe(false);
    }
  });

  it("shows no role in the Settings view of BD rights", () => {
    for (const row of acqMatrixForDisplay()) expect(row.roles).toEqual([]);
  });
});
