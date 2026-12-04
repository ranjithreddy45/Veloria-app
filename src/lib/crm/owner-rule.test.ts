import { describe, it, expect } from "vitest";
import { ownerChangeError, newLeadOwnerError, REASSIGN_DENIED } from "./owner-rule";

describe("ownerChangeError", () => {
  it("a Sales Head (leads:assign) may reassign anything", () => {
    expect(ownerChangeError({ canAssign: true, actorId: "h", currentOwnerId: "a", nextOwnerId: "b" })).toBeNull();
  });
  it("a rep may not hand a lead to someone else, or take one from a colleague", () => {
    expect(ownerChangeError({ canAssign: false, actorId: "me", currentOwnerId: "me", nextOwnerId: "b" })).toBe(REASSIGN_DENIED);
    expect(ownerChangeError({ canAssign: false, actorId: "me", currentOwnerId: "a", nextOwnerId: "me" })).toBe(REASSIGN_DENIED);
    expect(ownerChangeError({ canAssign: false, actorId: "me", currentOwnerId: "me", nextOwnerId: null })).toBe(REASSIGN_DENIED);
  });
  it("a rep may claim an unowned lead, and re-saving the same owner is not a change", () => {
    expect(ownerChangeError({ canAssign: false, actorId: "me", currentOwnerId: null, nextOwnerId: "me" })).toBeNull();
    expect(ownerChangeError({ canAssign: false, actorId: "me", currentOwnerId: "a", nextOwnerId: "a" })).toBeNull();
  });
});

describe("newLeadOwnerError", () => {
  it("a rep may leave it to the rules or take it; only a head picks someone else", () => {
    expect(newLeadOwnerError({ canAssign: false, actorId: "me", requestedOwnerId: "" })).toBeNull();
    expect(newLeadOwnerError({ canAssign: false, actorId: "me", requestedOwnerId: "me" })).toBeNull();
    expect(newLeadOwnerError({ canAssign: false, actorId: "me", requestedOwnerId: "b" })).toBe(REASSIGN_DENIED);
    expect(newLeadOwnerError({ canAssign: true, actorId: "h", requestedOwnerId: "b" })).toBeNull();
  });
});
