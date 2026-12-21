// ============================================================
// "Won this month" = leads WON this month, whenever they came in.
//
// Owner, 21 Dec 2026: an October lead that closes in December is a December
// win. The day it was won is Lead.wonAt (stamped once, when it first reaches
// Won). Counting Won by createdAt dropped every lead that came in earlier;
// counting by updatedAt moved a win into whatever month someone last edited it.
//
// "Came in this month" stays the right axis for one thing only: conversion of
// that month's leads (of the leads we got in October, how many became bookings).
//
// Leads marked Won before 5 Dec 2026 have no won date (marking Won was blocked
// until then), so they are in no month; "all time" still counts them by status.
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

/** Prisma filter for "won in this period" (a date filter on wonAt), or plain status for all time. */
export function wonInWhere(range?: { gte?: Date; lte?: Date; lt?: Date }): { status: "WON"; wonAt?: { gte?: Date; lte?: Date; lt?: Date } } {
  return range && Object.keys(range).length > 0 ? { status: "WON", wonAt: range } : { status: "WON" };
}
