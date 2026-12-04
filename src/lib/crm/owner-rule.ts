// ============================================================
// Who may change a lead's owner.
//
// Bulk "Assign to" always needed leads:assign (Sales Head / admins), but the
// single-lead paths (Edit, Quick edit, the list's Owner column) only checked
// leads:update, so a Sales Exec could hand any lead they could see to anyone.
// Rule (owner, 4 Dec 2026): changing an owner needs leads:assign, except that
// anyone may claim an UNOWNED lead for themselves. Plain module: pure and
// unit-tested; the server actions call it, the UI mirrors it.
// ============================================================

export const REASSIGN_DENIED = "Only a Sales Head can reassign leads.";

export function ownerChangeError(opts: {
  canAssign: boolean;
  actorId: string;
  currentOwnerId: string | null;
  nextOwnerId: string | null;
}): string | null {
  if (opts.canAssign) return null;
  const current = opts.currentOwnerId || null;
  const next = opts.nextOwnerId || null;
  if (next === current) return null; // not a change (the edit form re-sends it)
  if (!current && next === opts.actorId) return null; // claiming an unowned lead
  return REASSIGN_DENIED;
}

/** A new lead: without leads:assign you may leave the owner to the rules or take it yourself. */
export function newLeadOwnerError(opts: { canAssign: boolean; actorId: string; requestedOwnerId?: string | null }): string | null {
  if (opts.canAssign || !opts.requestedOwnerId || opts.requestedOwnerId === opts.actorId) return null;
  return REASSIGN_DENIED;
}
