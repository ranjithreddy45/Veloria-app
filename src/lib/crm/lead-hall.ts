// Which hall a lead is about.
//
// The hall is saved in two places, depending on how far the lead has got: the
// lead's own "preferred venue" and the hall on its quotation. On 18 Dec 2026
// only 445 of 3,017 leads had the first one, and 44 leads with none had a
// quotation that named the hall. So lists and calendars ask this one function,
// and say where the answer came from.
//
// A site visit's hall is deliberately not used: a cancelled visit, or a hall
// the system filled in for a one-venue user, would then read as the lead's
// hall, and the leads-list filter could not match it (visits are not a
// relation of Lead). The visit's own row on My Calendar says where it is.
//
// Display only: nothing here writes to a lead.

export type LeadHallSource = "lead" | "quote";

export interface LeadHall {
  /** Venue id; null for an outside hall typed on a quotation. */
  id: string | null;
  name: string;
  source: LeadHallSource;
}

export interface LeadHallInput {
  /** Lead.preferredVenue */
  preferred?: { id: string; name: string } | null;
  /** The lead's newest live quotation that names a hall. */
  quote?: { venue?: { id: string; name: string } | null; customVenueName?: string | null } | null;
}

/**
 * The lead's own choice first (a person set it), then what was quoted. Null
 * when the hall is not recorded in either place.
 */
export function leadHall(input: LeadHallInput): LeadHall | null {
  if (input.preferred?.name?.trim()) return { id: input.preferred.id, name: input.preferred.name.trim(), source: "lead" };
  if (input.quote?.venue?.name?.trim()) return { id: input.quote.venue.id, name: input.quote.venue.name.trim(), source: "quote" };
  const outside = input.quote?.customVenueName?.trim();
  if (outside) return { id: null, name: outside, source: "quote" };
  return null;
}

/**
 * A hall name short enough for a calendar pill or a table cell: every hall is
 * "Veloria Grand — …", so the prefix says nothing.
 * "Veloria Grand — Hosa Road · Grand Hall" → "Hosa Road · Grand Hall".
 */
export function shortHallName(name: string): string {
  const s = name.replace(/\s+/g, " ").trim();
  const cut = s.replace(/^veloria grand\b\s*[—–-]?\s*/i, "").trim();
  return cut || s;
}

/** "from quote": said only when the hall is not the lead's own field. */
export function hallSourceNote(source: LeadHallSource): string | null {
  return source === "quote" ? "from quote" : null;
}

/** Counts per hall for one day's leads, biggest first; leads with no hall last. */
export function countByHall<T extends { hall?: LeadHall | null }>(
  leads: readonly T[]
): { name: string | null; count: number }[] {
  const m = new Map<string, { name: string | null; count: number }>();
  for (const l of leads) {
    const name = l.hall ? shortHallName(l.hall.name) : null;
    const key = name ?? "";
    const row = m.get(key) ?? { name, count: 0 };
    row.count += 1;
    m.set(key, row);
  }
  return [...m.values()].sort((a, b) =>
    a.name === null ? 1 : b.name === null ? -1 : b.count - a.count || a.name.localeCompare(b.name)
  );
}
