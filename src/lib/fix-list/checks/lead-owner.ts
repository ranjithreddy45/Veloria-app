// Who owns a fix on a lead: its owner while they can still log in, else the
// fallback the check names. Pure.

export function leadFixOwner(assignedToId: string | null | undefined, active: ReadonlySet<string>, fallback: string | null): string | null {
  return assignedToId && active.has(assignedToId) ? assignedToId : fallback;
}
