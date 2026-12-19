import { describe, expect, it } from "vitest";
import { coolOffDaysForLostReason } from "@/lib/winback/winback-config";
import { isJunkLostReason, LOST_REASONS, lostHistoryNote, lostLeadData, lostReasonOf } from "./lost-reasons";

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
