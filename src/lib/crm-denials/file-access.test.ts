import { describe, expect, it } from "vitest";
import { decideScopedFileAccess } from "./file-access";

const ME = "user_crm";

describe("decideScopedFileAccess", () => {
  it("lets every staff member read the handbook", () => {
    expect(decideScopedFileAccess("hr/handbook/2026/11/abc.pdf", null, ME)).toEqual({ kind: "allow" });
  });

  it("fails closed without a registry row", () => {
    expect(decideScopedFileAccess("leads/2026/11/abc.jpg", null, ME)).toEqual({ kind: "deny" });
  });

  it("allows the CRM's own uploads", () => {
    expect(
      decideScopedFileAccess("hr/claims/2026/11/abc.jpg", { ownerType: "HrClaimAttachment", ownerId: "c1", createdById: ME }, ME),
    ).toEqual({ kind: "allow" });
  });

  it("ties lead photos and documents back to their record", () => {
    expect(
      decideScopedFileAccess("leads/2026/11/abc.jpg", { ownerType: "Lead", ownerId: "lead1", createdById: "someone" }, ME),
    ).toEqual({ kind: "lead", leadId: "lead1" });
    expect(
      decideScopedFileAccess("docs/2026/11/abc.pdf", { ownerType: "Document", ownerId: "doc1", createdById: null }, ME),
    ).toEqual({ kind: "document", documentId: "doc1" });
  });

  it("refuses BD, HR and finance files and owner-less rows", () => {
    for (const ownerType of ["AcqLead", "AcqDeal", "AcqAttachment", "HrClaimAttachment", "VendorBill", "Payout", "FinBankStatement"]) {
      expect(decideScopedFileAccess("x/2026/11/a.jpg", { ownerType, ownerId: "o1", createdById: "other" }, ME)).toEqual({ kind: "deny" });
    }
    expect(decideScopedFileAccess("leads/2026/11/a.jpg", { ownerType: "Lead", ownerId: null, createdById: "other" }, ME)).toEqual({ kind: "deny" });
  });

  it("never treats an empty viewer id as the uploader", () => {
    expect(decideScopedFileAccess("x/a.jpg", { ownerType: "VendorBill", ownerId: "b", createdById: "" }, "")).toEqual({ kind: "deny" });
  });
});
