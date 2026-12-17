// ============================================================
// Google Ads campaign → the area (venue) a lead is for.
// ------------------------------------------------------------
// 753 of the last 799 Google Ads leads arrived with no venue recorded, because
// the shared lead form never asks for one — but every property runs its own
// campaign, and the webhook is told which campaign the lead came from. This is
// the table from the KR Puram developer brief (16 Dec 2026).
//
// Keys are Lead.area keys (crm/areas.ts). The Corporate campaign has no single
// venue: it leaves the area blank and sends the lead to the Corporate team.
// A campaign missing from this table changes nothing — the lead is handled
// exactly as before.
//
// To add a campaign: one line here, then a matching test case.
// Pure — no database, no network.
// ============================================================

import type { SalesTeamKey } from "@/lib/crm/sales-team";

export interface CampaignPlacement {
  /** A Lead.area key, or null when the campaign covers no single venue. */
  area: string | null;
  /** Force this team CRM (otherwise the team comes from the event type). */
  salesTeam?: SalesTeamKey;
  /** For people reading the table. */
  campaign: string;
}

export const GADS_CAMPAIGN_PLACEMENT: Readonly<Record<string, CampaignPlacement>> = {
  "24556926680": { area: "KR_PURAM", campaign: "VG | Search | KR Puram | Large Events" },
  "24526650626": { area: "KR_PURAM", campaign: "KR Puram (paused)" },
  "24131600619": { area: "HOSA_ROAD", campaign: "Lead Generation | Hosa Road" },
  "24430172812": { area: "YELAHANKA", campaign: "Yelahanka | North Bengaluru" },
  "24521600526": { area: "INDIRANAGAR", campaign: "Indiranagar" },
  "24526650851": { area: "HSR_LAYOUT", campaign: "HSR" },
  "24551100610": { area: "BELLANDUR", campaign: "Bellandur" },
  "24526650623": { area: "ELECTRONIC_CITY", campaign: "Electronic City (paused)" },
  "24339175598": { area: null, salesTeam: "CORPORATE", campaign: "Corporate | Bengaluru" },
  // Paused campaigns (names checked in Google Ads, 17 Dec 2026). They send
  // nothing today; listed so a re-enabled one is placed from its first lead.
  "24526650632": { area: "BELLANDUR", salesTeam: "CORPORATE", campaign: "VG | Search | Bellandur Corporate (paused)" },
  "24402314399": { area: null, salesTeam: "WEDDING", campaign: "VG | Search | Wedding | Bengaluru (paused)" },
  "24003250976": { area: "HOSA_ROAD", campaign: "Hosa Road Campaign · Performance Max (paused)" },
  "24081074151": { area: "YELAHANKA", campaign: "Yelahanka Campaign · Performance Max (paused)" },
  "24111072847": { area: "BELLANDUR", campaign: "Bellandur Campaign · Performance Max (paused)" },
};

/** Where a Google Ads lead belongs, from the campaign_id in the webhook body. */
export function placementForCampaign(campaignId: unknown): CampaignPlacement | null {
  if (campaignId == null || campaignId === "") return null;
  // Google sends a JSON number; a number this long is still exact as a double.
  const key = String(campaignId).trim();
  return GADS_CAMPAIGN_PLACEMENT[key] ?? null;
}
