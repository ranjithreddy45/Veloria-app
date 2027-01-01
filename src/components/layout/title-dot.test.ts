import { describe, expect, it } from "vitest";
import { isLandingPath, isRecordId, titleTakesDot } from "./title-dot";

// The path rules: which pages are landing or list pages (they take the
// "Related work" line) and which are one record, a form or a portal page.
// Page titles no longer end in a gold full stop.

describe("isRecordId", () => {
  it("knows a cuid, a number and a uuid", () => {
    expect(isRecordId("cmyag6qpy000t0ekizp5uey9e")).toBe(true);
    expect(isRecordId("42")).toBe(true);
    expect(isRecordId("3f2b8c1e-9a4d-4c1b-8f0e-2d6a7b9c0e11")).toBe(true);
  });

  it("leaves ordinary path words alone", () => {
    for (const word of ["leads", "follow-ups", "contract-templates", "command-center", "regularizations", "q4"]) {
      expect(isRecordId(word), word).toBe(false);
    }
  });
});

describe("isLandingPath", () => {
  it("is true for landing and list pages", () => {
    for (const path of ["/contacts", "/invoices", "/my-work", "/leads/followups", "/settings/users", "/people/attendance/muster", "/finance/money/in"]) {
      expect(isLandingPath(path), path).toBe(true);
    }
  });

  it("is false for a record page, wherever the id sits", () => {
    expect(isLandingPath("/contacts/cmyag6qpy000t0ekizp5uey9e")).toBe(false);
    expect(isLandingPath("/leads/cmyajm3e000lo0eg13t5ksr86/edit")).toBe(false);
    expect(isLandingPath("/bd/contracts/cmyag6qim000d0eki0lg3fprz/amendments")).toBe(false);
    expect(isLandingPath("/tickets/1042")).toBe(false);
  });

  it("is false for new, edit and import screens", () => {
    expect(isLandingPath("/leads/new")).toBe(false);
    expect(isLandingPath("/contacts/import")).toBe(false);
    expect(isLandingPath("/settings/company/edit")).toBe(false);
    expect(isLandingPath("/leads/new/")).toBe(false);
  });

  it("is false outside the staff app", () => {
    expect(isLandingPath("/portal/bookings")).toBe(false);
    expect(isLandingPath("/vendor-portal")).toBe(false);
    expect(isLandingPath("/venue-portal/calendar")).toBe(false);
    // A staff page whose name merely starts the same way is still a landing.
    expect(isLandingPath("/portal-settings")).toBe(true);
  });

  it("is false when there is no path to read", () => {
    expect(isLandingPath(null)).toBe(false);
    expect(isLandingPath("")).toBe(false);
  });
});

describe("titleTakesDot", () => {
  it("is false for every title: the design has no dot after a page title", () => {
    expect(titleTakesDot("Invoices", "/invoices")).toBe(false);
    expect(titleTakesDot("Follow-ups", "/leads/followups")).toBe(false);
    expect(titleTakesDot("All done.", "/my-work")).toBe(false);
    expect(titleTakesDot("Sai Varma", "/contacts/cmyag6qpy000t0ekizp5uey9e")).toBe(false);
  });
});
