import { describe, expect, it } from "vitest";
import {
  areaFilterKeys,
  areaFilterOptions,
  areaLabel,
  areaNameFold,
  builtInAreaForName,
  cleanCustomAreaName,
  customAreaKey,
  isCustomAreaKey,
  isLeadArea,
} from "./areas";

describe("team-added lead areas", () => {
  it("tidies a typed name and refuses junk", () => {
    expect(cleanCustomAreaName("  Sarjapur   Road ")).toBe("Sarjapur Road");
    expect(cleanCustomAreaName("x")).toBeNull();
    expect(cleanCustomAreaName("12345")).toBeNull();
    expect(cleanCustomAreaName("a".repeat(41))).toBeNull();
    expect(cleanCustomAreaName("Koramangala\n5th Block")).toBe("Koramangala 5th Block");
  });

  it("keys carry the name, so labels need no lookup", () => {
    const k = customAreaKey("Sarjapur Road");
    expect(k).toBe("C:Sarjapur Road");
    expect(isCustomAreaKey(k)).toBe(true);
    expect(areaLabel(k)).toBe("Sarjapur Road");
    expect(isLeadArea(k)).toBe(false);
  });

  it("rejects malformed custom keys", () => {
    expect(isCustomAreaKey("C:")).toBe(false);
    expect(isCustomAreaKey("C: padded ")).toBe(false);
    expect(isCustomAreaKey("HOSA_ROAD")).toBe(false);
    expect(areaLabel("C:")).toBeNull();
  });

  it("built-in labels are unchanged", () => {
    expect(areaLabel("HOSA_ROAD")).toBe("Hosa Road");
    expect(areaLabel("NOPE")).toBeNull();
  });

  it("a typed name that is already a built-in area maps to it", () => {
    expect(builtInAreaForName("whitefield")).toBe("WHITEFIELD");
    expect(builtInAreaForName("E-City")).toBe("ELECTRONIC_CITY");
    expect(builtInAreaForName("H.S.R Layout")).toBe("HSR_LAYOUT");
    expect(builtInAreaForName("Sarjapur Road")).toBe("SARJAPUR");
    expect(builtInAreaForName("Kanakapura Road")).toBeNull();
  });

  it("folds names for duplicate checks", () => {
    expect(areaNameFold("Sarjapur Road")).toBe(areaNameFold("sarjapur-road"));
  });

  it("filters accept a custom key and list added areas", () => {
    expect(areaFilterKeys("C:Sarjapur Road")).toEqual(["C:Sarjapur Road"]);
    expect(areaFilterKeys("C:")).toBeUndefined();
    const opts = areaFilterOptions(["C:Sarjapur Road", "junk"]);
    expect(opts.some((o) => o.value === "C:Sarjapur Road" && o.label === "Sarjapur Road")).toBe(true);
    expect(opts.some((o) => o.value === "junk")).toBe(false);
    expect(opts[opts.length - 1].label).toBe("Area not known");
  });
});

describe("builtInAreaForName — zones and Other", () => {
  it("maps a typed zone or 'Other' to the built-in entry instead of a new area", () => {
    expect(builtInAreaForName("North")).toBe("ZONE_NORTH");
    expect(builtInAreaForName("east")).toBe("ZONE_EAST");
    expect(builtInAreaForName("South East")).toBe("ZONE_SOUTH_EAST");
    expect(builtInAreaForName("South-East")).toBe("ZONE_SOUTH_EAST");
    expect(builtInAreaForName("Other")).toBe("OTHER");
    expect(builtInAreaForName("Kanakapura Road")).toBeNull();
  });
});
