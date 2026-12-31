"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronLeft, ChevronRight, CircleCheckBig, FileCheck2, Phone, PhoneOutgoing, Wallet, type LucideIcon } from "lucide-react";
import { dueText, verbFor, type AttentionKind, type AttentionRow } from "@/lib/home/needs-attention";
import { cn, formatINR } from "@/lib/utils";

// ============================================================
// "Up next" (owner's Combined layout, 31 Dec 2026): the one thing to do now,
// over the palace at dusk. It walks the same rows as the work queue, most
// urgent first, one at a time; the count is how many are waiting in all.
// It only opens pages: nothing is saved from here.
// ============================================================

const KIND: Readonly<Record<AttentionKind, { icon: LucideIcon; label: string }>> = {
  followup: { icon: PhoneOutgoing, label: "Follow-up" },
  payment: { icon: Wallet, label: "Payment" },
  approval: { icon: FileCheck2, label: "Approval" },
};

/** The lead page's "Log a call or note" box (desk-composer.tsx); the desk opens the tab that holds it. */
const CALL_LOGGER = "#lead-desk-composer";

const RING = "outline-none focus-visible:ring-2 focus-visible:ring-white/70";
const GOLD_PILL = `inline-flex min-h-11 items-center gap-2 rounded-xl bg-[linear-gradient(180deg,#fde9b8,#f3cf7c)] px-4 text-copy font-semibold text-[#4b0c2d] shadow-sm transition-[filter] hover:brightness-105 ${RING} focus-visible:ring-offset-2 focus-visible:ring-offset-[#4b0c2d]`;
const DARK_PILL = `inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/45 bg-black/20 px-4 text-copy font-semibold text-white backdrop-blur-sm transition-colors hover:bg-black/35 ${RING}`;
const STEP = `flex size-10 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 disabled:opacity-40 disabled:hover:bg-transparent ${RING}`;

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** "Due yesterday", "Due today", "Due 17 Dec". */
function dueLine(dueKey: string, today: string): string {
  const text = dueText(dueKey, today);
  return `Due ${text === "Today" || text === "Yesterday" ? text.toLowerCase() : text}`;
}

export function UpNextCard({
  rows,
  total,
  viewerId,
  today,
  canOpenLeads,
  moreHref,
  className,
}: {
  /** Already mixed (mixRows), most urgent first; may be empty. */
  rows: AttentionRow[];
  /** How many are waiting in all (at least rows.length). */
  total: number;
  viewerId: string;
  /** India day key, yyyy-MM-dd. */
  today: string;
  canOpenLeads: boolean;
  /** Where the rows beyond the loaded ones are; null = nowhere this person may open. */
  moreHref?: string | null;
  className?: string;
}) {
  const [index, setIndex] = React.useState(0);
  // The list can get shorter under us (a refresh after a call is logged).
  const at = Math.min(index, Math.max(0, rows.length - 1));
  const r = rows[at] ?? null;
  // Without a page that holds the rest, the count is what can be walked here.
  const count = moreHref ? Math.max(total, rows.length) : rows.length;

  const kind = r ? KIND[r.kind] : null;
  const Icon = kind?.icon ?? CircleCheckBig;
  const who = r ? (r.ownerId === viewerId ? "You" : r.ownerName ? first(r.ownerName) : null) : null;
  const late = !!r?.dueKey && r.dueKey < today;
  // Only a lead's own page has the call logger; an invoice or the approvals page does not.
  // And only the person who holds the lead is sure to be able to write on it.
  const logCall = r && r.kind === "followup" && r.ownerId === viewerId && r.href.startsWith("/leads/") && !r.href.includes("#") ? `${r.href}${CALL_LOGGER}` : null;
  // More are waiting than were loaded: after the last one, the arrow opens the full list.
  const onward = at >= rows.length - 1 && count > rows.length ? (moreHref ?? null) : null;

  // One pager, drawn in one of two places: beside the due line on a phone, beside the buttons from a tablet up.
  const pager = (place: string) =>
    rows.length > 1 && (
      <div className={`flex shrink-0 items-center gap-0.5 rounded-full border border-white/25 bg-black/35 px-1 backdrop-blur-sm ${place}`}>
        <button type="button" aria-label="Previous" disabled={at === 0} onClick={() => setIndex(at - 1)} className={STEP}>
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <p className="numeric min-w-[3.5rem] whitespace-nowrap text-center text-body font-semibold" aria-live="polite">
          <span className="sr-only">Item </span>
          {at + 1} / {count.toLocaleString("en-IN")}
        </p>
        {onward ? (
          <Link href={onward} aria-label="Open the full list" title="Open the full list" className={STEP}>
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        ) : (
          <button type="button" aria-label="Next" disabled={at >= rows.length - 1} onClick={() => setIndex(at + 1)} className={STEP}>
            <ChevronRight className="size-4" aria-hidden />
          </button>
        )}
      </div>
    );

  return (
    <section
      id="upnext"
      aria-label="Up next"
      className={cn("relative isolate flex min-h-[232px] min-w-0 scroll-mt-24 flex-col justify-between overflow-hidden rounded-[22px] bg-[#4b0c2d] p-5 text-white shadow-premium sm:p-7", className)}
    >
      <div aria-hidden className="absolute inset-0 -z-10 bg-[url(/dashboard/mission-palace.webp)] bg-cover bg-[position:78%_32%]" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,#3d0c28f5_0%,#470f2de0_38%,#4b0f2f8a_68%,#4b0f2f33_100%),linear-gradient(0deg,#300c24d9_0%,#330e2899_34%,transparent_66%)]" />

      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-detail font-semibold uppercase tracking-[0.12em] text-gold-bright">
          <Icon className="size-[18px] shrink-0" aria-hidden />
          <span>Up next</span>
          {kind && (
            <>
              <span aria-hidden>·</span>
              <span>{kind.label}</span>
            </>
          )}
          {who && (
            <>
              <span aria-hidden>·</span>
              <span>{who}</span>
            </>
          )}
        </p>

        <h2 className="large-title mt-3 line-clamp-2 text-[30px] leading-tight text-white [overflow-wrap:anywhere] sm:text-[38px]">{r ? r.name : "You are up to date"}</h2>

        {r ? (
          <>
            <p className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-copy font-medium text-white/95">
              <span className="min-w-0 [overflow-wrap:anywhere]">{r.what}</span>
              {r.amount !== null && (
                <>
                  <span aria-hidden className="text-white/60">·</span>
                  <span className="numeric whitespace-nowrap">{formatINR(Math.round(r.amount))}</span>
                </>
              )}
              {r.dueKey && (
                <>
                  <span aria-hidden className="text-white/60 max-sm:hidden">·</span>
                  <span className={cn("numeric whitespace-nowrap max-sm:hidden", late ? "text-gold-bright" : "text-white/95")}>{dueLine(r.dueKey, today)}</span>
                </>
              )}
            </p>
            {/* On a phone the day has its own line, and the pager shares it. */}
            {(r.dueKey || rows.length > 1) && (
              <div className="mt-1 flex min-h-6 items-center justify-between gap-3 text-copy font-medium sm:hidden">
                <span className={cn("numeric whitespace-nowrap", late ? "text-gold-bright" : "text-white/95")}>{r.dueKey ? dueLine(r.dueKey, today) : ""}</span>
                {pager("")}
              </div>
            )}
          </>
        ) : (
          <p className="mt-2 text-copy font-medium text-white/95">Nothing is waiting for you right now.</p>
        )}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {r ? (
            <>
              <Link href={r.href} aria-label={`${verbFor(r, viewerId)}: ${r.name}, ${r.what}`} className={GOLD_PILL}>
                <span>{verbFor(r, viewerId)}</span>
                <ArrowUpRight className="size-[18px] shrink-0" aria-hidden />
              </Link>
              {logCall && (
                <Link href={logCall} aria-label={`Log a call with ${r.name}`} className={DARK_PILL}>
                  <Phone className="size-[17px] shrink-0" aria-hidden />
                  <span>Log call</span>
                </Link>
              )}
            </>
          ) : (
            canOpenLeads && (
              <Link href="/leads" className={GOLD_PILL}>
                <span>Open leads</span>
                <ArrowUpRight className="size-[18px] shrink-0" aria-hidden />
              </Link>
            )
          )}
        </div>

        {pager("ml-auto max-sm:hidden")}
      </div>
    </section>
  );
}
