/** The Google Ads review of a lead, not its sales status. */
export const AD_QUALITY_LABEL: Record<string, string> = {
  UNREVIEWED: "Unreviewed",
  QUALIFIED: "Qualified",
  JUNK_ACCIDENTAL: "Junk: mistake",
  JUNK_WRONG_SERVICE: "Junk: wrong service",
  JUNK_OUT_OF_AREA: "Junk: out of area",
  JUNK_PRICE_ONLY: "Junk: budget",
  JUNK_UNREACHABLE: "Junk: unreachable",
  DUPLICATE: "Duplicate",
};

export { LEAD_STATUS_LIST as STATUS_TABS, leadStatusLabel as statusLabel, titleCase } from "@/lib/crm/lead-status-label";
