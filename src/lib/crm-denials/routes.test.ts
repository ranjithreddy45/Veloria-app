import { describe, expect, it } from "vitest";
import { isCompanyWidePath, isDeniedForVenueScopedRole } from "./routes";

const CRM = "CUSTOMER_RELATIONSHIP_MANAGER";

describe("isDeniedForVenueScopedRole", () => {
  it("refuses company-wide pages for the CRM", () => {
    for (const p of [
      "/sales/dashboard",
      "/sales/reports",
      "/sales/teams",
      "/analytics",
      "/analytics/budget",
      "/reports",
      "/reports/marketing-attribution",
      "/quality",
      "/marketing",
      "/pricing/demand",
      "/pricing/demand/hot-dates",
      "/concierge",
      "/admin/draw",
      "/approvals",
      "/approvals/abc123",
      "/collections",
      "/settings",
      "/settings/users",
      "/settings/venue-crm",
      "/approvals/",
    ]) {
      expect(isDeniedForVenueScopedRole(CRM, p), p).toBe(true);
    }
  });

  it("keeps the CRM's working and personal pages open", () => {
    for (const p of [
      "/dashboard",
      "/leads",
      "/leads/abc",
      "/bookings/abc",
      "/pricing",
      "/pricing/rate-plans",
      "/settings/notifications",
      "/settings/security",
      "/settings/rep-availability",
      "/performance",
      "/performance/kra",
      "/performance/velos",
      "/performance/u_123",
      "/me/security",
      "/salesforce", // not under /sales/*
      "/reportsx",
      "/my-work",
    ]) {
      expect(isDeniedForVenueScopedRole(CRM, p), p).toBe(false);
    }
  });

  it("is a no-op for every other role", () => {
    for (const role of ["SUPER_ADMIN", "ADMIN", "SALES_EXEC", "SALES_HEAD", "EVENT_COORDINATOR", "VENUE_OWNER", "", null, undefined]) {
      expect(isDeniedForVenueScopedRole(role, "/sales/dashboard")).toBe(false);
      expect(isDeniedForVenueScopedRole(role, "/settings")).toBe(false);
      expect(isDeniedForVenueScopedRole(role, "/approvals")).toBe(false);
    }
  });
});

describe("isCompanyWidePath", () => {
  it("matches whole path segments only", () => {
    expect(isCompanyWidePath("/settingsx")).toBe(false);
    expect(isCompanyWidePath("/approvalsfoo")).toBe(false);
    expect(isCompanyWidePath("/settings/notificationsx")).toBe(true);
  });
});
