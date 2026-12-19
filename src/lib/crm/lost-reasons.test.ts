import { describe, expect, it } from "vitest";
import { coolOffDaysForLostReason } from "@/lib/winback/winback-config";
import { isJunkLostReason, isJunkQuality, LOST_REASONS, lostHistoryNote, lostLeadData, lostReasonOf, reopenedLeadData } from "./lost-reasons";

describe("lost reasons", () => {
  it("only accepts a reason from the list", () => {
    expect(lostReasonOf("PRICE_HIGH")?.label).toBe("Price too high");
    for (const bad of [undefined, null, "", "Price too high", "toString"]) expect(lostReasonOf(bad)).toBeNull();
  });

  it("never brings a win-back message forward: every label waits the default time", () => {
    const usual = coolOffDaysForLostReason(null);
    for (const r of LOST_REASONS) expect([r.label, coolOffDaysForLostReason(r.label)]).toEqual([r.label, usual]);
  });

  it("junk fills in the ad quality only when nobody reviewed it", () => {
    const junk = lostReasonOf("JUNK_OUT_OF_AREA")!;
    expect(lostLeadData(junk, "UNREVIEWED")).toMatchObject({ lostReason: "Outside our area", leadQuality: "JUNK_OUT_OF_AREA", qlUploadStatus: "SKIPPED" });
    expect(lostLeadData(junk, "QUALIFIED")).toEqual({ lostReason: "Outside our area" });
    expect(lostLeadData(lostReasonOf("PRICE_HIGH")!, "UNREVIEWED")).toEqual({ lostReason: "Price too high" });
  });

  it("never touches the first-qualified time", () => {
    for (const r of LOST_REASONS) expect(lostLeadData(r, "UNREVIEWED")).not.toHaveProperty("qualifiedAt");
  });

  it("reopening takes back the junk mark that came with the reason, and only that", () => {
    const closed = lostLeadData(lostReasonOf("JUNK_UNREACHABLE")!, "UNREVIEWED");
    expect(reopenedLeadData(closed)).toEqual({ lostReason: null, leadQuality: "UNREVIEWED", qualityReason: null, qlUploadStatus: "PENDING" });
    // Marked by hand with another reason text, or a different quality: stays.
    expect(reopenedLeadData({ ...closed, qualityReason: "Called 3 times" })).toEqual({ lostReason: null });
    expect(reopenedLeadData({ ...closed, leadQuality: "DUPLICATE" })).toEqual({ lostReason: null });
    expect(reopenedLeadData({ lostReason: null, leadQuality: "DUPLICATE", qualityReason: null })).toEqual({});
  });

  it("knows which qualities are junk", () => {
    expect(["DUPLICATE", "JUNK_PRICE_ONLY", "UNREVIEWED", "QUALIFIED", null].map(isJunkQuality)).toEqual([true, true, false, false, false]);
  });

  it("knows its own junk labels and nobody else's", () => {
    expect(isJunkLostReason("Duplicate enquiry")).toBe(true);
    for (const other of [null, "Price too high", "Not a customer: Vendor"]) expect(isJunkLostReason(other)).toBe(false);
  });

  it("keeps the typed note beside the reason", () => {
    const r = lostReasonOf("BOOKED_ELSEWHERE")!;
    expect(lostHistoryNote(r, "  Went with a hotel ")).toBe("Booked elsewhere: Went with a hotel");
    expect(lostHistoryNote(r, "   ")).toBe("Booked elsewhere");
  });
});
