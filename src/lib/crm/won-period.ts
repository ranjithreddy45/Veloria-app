// ============================================================
// "Won this month" = leads WON this month, whenever they came in.
//
// Owner, 21 Dec 2026: an October lead that closes in December is a December
// win. The day it was won is its closing day (closed-day.ts), NOT Lead.wonAt,
// which is only when someone pressed Won: a November close marked in December
// is a November win (owner, 28 Dec 2026). Callers put the closing day in
// `wonAt`; database counts use wonInWhere (closed-days.server.ts). Counting Won by createdAt dropped every lead that came in earlier;
// counting by updatedAt moved a win into whatever month someone last edited it.
//
// "Came in this month" stays the right axis for one thing only: conversion of
// that month's leads (of the leads we got in October, how many became bookings).
//
// A Won lead with no known closing day is in no month; "all time" still counts it.
// ============================================================

export interface WonLead {
  status: string;
  wonAt: Date | string | null;
}

/** Leads won in [start, end). `start` null = all time: every Won lead, dated or not. */
export function isWonIn(lead: WonLead, start: Date | null, end: Date | null = null): boolean {
  if (lead.status !== "WON") return false;
  if (!start && !end) return true;
  if (!lead.wonAt) return false;
  const t = new Date(lead.wonAt).getTime();
  return (!start || t >= start.getTime()) && (!end || t < end.getTime());
}

export function countWonIn(leads: readonly WonLead[], start: Date | null, end: Date | null = null): number {
  let n = 0;
  for (const l of leads) if (isWonIn(l, start, end)) n++;
  return n;
}
