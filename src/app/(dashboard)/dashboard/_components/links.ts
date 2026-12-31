// Every number on the dashboard opens the list it was counted from, already
// filtered (owner, 22 Dec 2026: "everything has to be clickable and connect to
// the right information"). The addresses are built here from the same rules the
// numbers use; each target page reads them.

/** The open statuses (everything but Won and Lost), as the Open leads figure counts them. */
export const OPEN_STATUSES = "NEW,NOT_CONNECTED,CONTACT_NOT_CONNECTED,CONTACTED,QUALIFIED,PROPOSAL_SENT,NEGOTIATION";

/** Each pipeline row counts leads at that stage or beyond (and still open or won). */
const STAGE_STATUSES: Readonly<Record<string, string>> = {
  CONTACTED: "CONTACTED,QUALIFIED,PROPOSAL_SENT,NEGOTIATION,WON",
  QUALIFIED: "QUALIFIED,PROPOSAL_SENT,NEGOTIATION,WON",
  PROPOSAL_SENT: "PROPOSAL_SENT,NEGOTIATION,WON",
  NEGOTIATION: "NEGOTIATION,WON",
};

/** "All time" for the sold filter starts before the first sale. */
export const SOLD_FROM_ALL = "2020-01-01";

/** /leads over every lead (scope=all), with these filters. Empty values are left out. */
export function leadsHref(filters: Record<string, string | null | undefined>): string {
  const q = new URLSearchParams({ scope: "all" });
  for (const [k, v] of Object.entries(filters)) if (v) q.set(k, v);
  return `/leads?${q.toString()}`;
}

/** Where a pipeline row leads: the leads it counted. */
export function stageHref(stage: string, from: string | null, today: string): string {
  return stage === "WON"
    ? leadsHref({ status: "WON", wonFrom: from, wonTo: from ? today : null })
    : leadsHref({ createdFrom: from, createdTo: from ? today : null, status: stage === "NEW" ? null : STAGE_STATUSES[stage] });
}

/** First and last India day of a "yyyy-MM" month, the last capped at today. */
export function monthDays(monthKey: string, today: string): { from: string; to: string } {
  const [y, m] = monthKey.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const to = `${monthKey}-${String(last).padStart(2, "0")}`;
  return { from: `${monthKey}-01`, to: to > today ? today : to };
}

/** What this viewer may open (each target's route permission, override-aware). */
export interface DashboardLinks {
  leads: boolean;
  payments: boolean;
  collections: boolean;
  bookings: boolean;
  performance: boolean;
  approvals: boolean;
}
