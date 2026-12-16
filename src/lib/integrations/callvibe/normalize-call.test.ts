import { describe, expect, it } from "vitest";
import { normalizeCall } from "../callvibe";

// CallVibe's push (/api/v1/push/call-activity) sends a call's callId as
// external_call_id. The pull must key on the same value, or every pulled call
// is stored a second time next to its pushed twin (281 were, Nov–Dec 2026).

describe("normalizeCall id", () => {
  it("keys on callId, keeping the row id only for duplicate checks", () => {
    const call = normalizeCall({ id: "row-17", callId: "cv-call-9", phone: "+919876543210", startTime: "2026-12-16T10:00:00Z" });
    expect(call?.id).toBe("cv-call-9");
    expect(call?.legacyId).toBe("row-17");
  });

  it("falls back to id when there is no callId", () => {
    const call = normalizeCall({ id: "row-17", phone: "+919876543210", startTime: "2026-12-16T10:00:00Z" });
    expect(call?.id).toBe("row-17");
    expect(call?.legacyId).toBeNull();
  });

  it("reads call_id spelled the snake_case way", () => {
    const call = normalizeCall({ id: "row-17", call_id: "cv-call-9", startTime: "2026-12-16T10:00:00Z" });
    expect(call?.id).toBe("cv-call-9");
  });
});
