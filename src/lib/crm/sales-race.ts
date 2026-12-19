// ============================================================
// The month's race: who has done most of their OWN target. Pure.
// A ₹10 L and a ₹20 L target compete fairly, and equal shares share a place.
// ============================================================

export interface RaceInput {
  id: string;
  name: string;
  achieved: number;
  target: number;
  points: number;
}

export interface Racer extends RaceInput {
  /** 1-based. Null until something is achieved. */
  place: number | null;
  pct: number;
  /** Rupees of advance-received bookings that would put them ahead of the next person. */
  toPass: { name: string; amount: number } | null;
}

export function rankRace(people: readonly RaceInput[]): Racer[] {
  const share = (p: RaceInput) => p.achieved / p.target;
  const sorted = people.filter((p) => p.target > 0).sort((a, b) => share(b) - share(a) || b.points - a.points || a.name.localeCompare(b.name));
  return sorted.map((p) => {
    const ahead = sorted.filter((x) => share(x) > share(p)).at(-1);
    return {
      ...p,
      place: p.achieved > 0 ? sorted.filter((x) => share(x) > share(p)).length + 1 : null,
      pct: Math.round(share(p) * 100),
      toPass: ahead ? { name: ahead.name, amount: Math.floor(share(ahead) * p.target - p.achieved) + 1 } : null,
    };
  });
}
