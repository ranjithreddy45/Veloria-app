import { describe, it, expect } from "vitest";
import {
  CALL_OUTCOMES,
  callDispositionReachedCustomer,
  callOutcomeLabel,
  callOutcomeReachedCustomer,
  isCallOutcome,
} from "./call-outcome";

describe("call outcomes", () => {
  it("lists the four outcomes, with no default baked in", () => {
    expect(CALL_OUTCOMES.map((o) => o.value)).toEqual(["CONNECTED", "NO_ANSWER", "BUSY", "FOLLOW_UP"]);
  });

  it("accepts only real outcomes", () => {
    expect(isCallOutcome("CONNECTED")).toBe(true);
    expect(isCallOutcome("FOLLOW_UP")).toBe(true);
    expect(isCallOutcome("")).toBe(false);
    expect(isCallOutcome(null)).toBe(false);
    expect(isCallOutcome(undefined)).toBe(false);
    expect(isCallOutcome("connected")).toBe(false);
    expect(isCallOutcome("VOICEMAIL")).toBe(false);
  });

  it("counts only Connected and Needs follow-up as reaching the customer", () => {
    expect(callOutcomeReachedCustomer("CONNECTED")).toBe(true);
    expect(callOutcomeReachedCustomer("FOLLOW_UP")).toBe(true);
    expect(callOutcomeReachedCustomer("NO_ANSWER")).toBe(false);
    expect(callOutcomeReachedCustomer("BUSY")).toBe(false);
    expect(callOutcomeReachedCustomer(null)).toBe(false);
    expect(callOutcomeReachedCustomer("")).toBe(false);
  });

  it("labels stored outcomes and keeps unknown old values visible", () => {
    expect(callOutcomeLabel("NO_ANSWER")).toBe("No answer");
    expect(callOutcomeLabel("SOMETHING_OLD")).toBe("SOMETHING_OLD");
    expect(callOutcomeLabel(null)).toBeNull();
  });

  it("applies the same rule to /crm/calls dispositions", () => {
    expect(callDispositionReachedCustomer("COMPLETED")).toBe(true);
    expect(callDispositionReachedCustomer("CALLBACK_REQUESTED")).toBe(true);
    for (const d of ["NO_ANSWER", "BUSY", "VOICEMAIL", "WRONG_NUMBER", "", null, undefined]) {
      expect(callDispositionReachedCustomer(d)).toBe(false);
    }
  });
});
