/** The words for a lead's status, in pipeline order. */
export const LEAD_STATUS_LIST: { value: string; label: string }[] = [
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

export function leadStatusLabel(value: string): string {
  return LEAD_STATUS_LIST.find((t) => t.value === value)?.label ?? titleCase(value);
}

export function titleCase(raw: string): string {
  return raw
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
