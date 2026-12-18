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

export const STATUS_TABS: { value: string; label: string }[] = [
  { value: "NEW", label: "New" },
  { value: "NOT_CONNECTED", label: "Not Connected" },
  { value: "CONTACT_NOT_CONNECTED", label: "Contact not Connected" },
  { value: "CONTACTED", label: "Contacted" },
  { value: "QUALIFIED", label: "Qualified" },
  { value: "PROPOSAL_SENT", label: "Proposal" },
  { value: "NEGOTIATION", label: "Negotiation" },
  { value: "WON", label: "Won" },
  { value: "LOST", label: "Lost" },
];

export function statusLabel(value: string): string {
  return STATUS_TABS.find((t) => t.value === value)?.label ?? titleCase(value);
}

export function titleCase(raw: string): string {
  return raw
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
