import { describe, expect, it } from "vitest";
import { isLeadArea } from "@/lib/crm/areas";
import { GADS_CAMPAIGN_PLACEMENT, placementForCampaign } from "./gads-campaign-area";

describe("Google Ads campaign → area", () => {
  it.each([
    [24556926680, "KR_PURAM"],
    [24526650626, "KR_PURAM"],
    [24131600619, "HOSA_ROAD"],
    [24430172812, "YELAHANKA"],
    [24521600526, "INDIRANAGAR"],
    [24526650851, "HSR_LAYOUT"],
    [24551100610, "BELLANDUR"],
    [24526650623, "ELECTRONIC_CITY"],
  ])("campaign %s → %s", (id, area) => {
    expect(placementForCampaign(id)?.area).toBe(area);
    expect(placementForCampaign(String(id))?.area).toBe(area);
  });

  it("Corporate has no venue and goes to the Corporate team", () => {
    expect(placementForCampaign(24339175598)).toMatchObject({ area: null, salesTeam: "CORPORATE" });
  });

  it("unknown or missing campaigns place nothing", () => {
    expect(placementForCampaign(456)).toBeNull();
    expect(placementForCampaign(undefined)).toBeNull();
    expect(placementForCampaign("")).toBeNull();
  });

  it("every area in the table is a real Lead.area key", () => {
    for (const p of Object.values(GADS_CAMPAIGN_PLACEMENT)) {
      if (p.area) expect(isLeadArea(p.area)).toBe(true);
    }
  });
});
