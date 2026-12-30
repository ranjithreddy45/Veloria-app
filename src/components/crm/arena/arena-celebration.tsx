"use client";

import * as React from "react";
import { toast } from "sonner";

import { celebrate } from "@/lib/celebrate";
import { MILESTONES, newsSince, type Seen } from "@/lib/crm/dashboard-game";

// ============================================================
// Cheers once when something new happened since this person last opened the
// dashboard: the target reached a new level, or someone finished theirs.
// Remembered in this browser only; a first visit and a new month stay quiet.
// Purely cosmetic: it reads figures the page already has and stores nothing
// on the server.
// ============================================================

const KEY = "vg-arena-seen";

export function ArenaCelebration({ month, monthName, level, mine, done }: { /** "2026-12" */ month: string; monthName: string; level: number; /** The target is the viewer's own. */ mine: boolean; done: { id: string; name: string; me: boolean }[] }) {
  const ids = done.map((d) => d.id).sort().join(",");
  React.useEffect(() => {
    const now: Seen = { month, level, done: ids ? ids.split(",") : [] };
    let before: Seen | null = null;
    try {
      const raw = window.localStorage.getItem(KEY);
      const parsed = raw ? (JSON.parse(raw) as Partial<Seen>) : null;
      if (parsed && typeof parsed.month === "string" && typeof parsed.level === "number" && Array.isArray(parsed.done)) before = { month: parsed.month, level: parsed.level, done: parsed.done.map(String) };
      window.localStorage.setItem(KEY, JSON.stringify(now));
    } catch {
      return; // No storage (private mode): nothing to compare with, so no cheer.
    }
    const news = newsSince(before, now);
    const lines: string[] = [];
    if (news.level !== null) {
      const pct = MILESTONES[news.level - 1];
      lines.push(pct === 100 ? `${mine ? "Your" : "The team's"} ${monthName} target is done.` : `${mine ? "You" : "The team"} reached level ${news.level}: ${pct}% of the ${monthName} target.`);
    }
    for (const id of news.done) {
      const who = done.find((d) => d.id === id);
      if (who) lines.push(who.me ? `You finished your ${monthName} target.` : `${who.name} finished the ${monthName} target.`);
    }
    if (lines.length === 0) return;
    celebrate({ particleCount: 140, spread: 90 });
    for (const line of lines) toast.success(line);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `done` is covered by `ids`
  }, [month, monthName, level, mine, ids]);
  return null;
}
