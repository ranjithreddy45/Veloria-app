/** What the Campaign column and filter call a lead's campaign. */
export interface CampaignFacts {
  gadsCampaignId: string | null;
  utmCampaign: string | null;
  campaign: string | null;
  campaignRef: { name: string } | null;
}

export function campaignLabel(a: CampaignFacts | null | undefined): string | null {
  return (
    a?.campaignRef?.name ||
    (a?.gadsCampaignId ? `Campaign ${a.gadsCampaignId}` : null) ||
    a?.utmCampaign ||
    a?.campaign ||
    null
  );
}

export function hasClickId(a: { gclid: string | null; gbraid: string | null; wbraid: string | null } | null | undefined): boolean {
  return !!(a?.gclid || a?.gbraid || a?.wbraid);
}
