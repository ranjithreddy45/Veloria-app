"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { LeadQueueData, LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { CallLink, displayFor, formatMoney, LeadFace, NextAction, openLeadFromRow, Owner, phoneText, StatusPicker } from "./lead-row-parts";
import { EventCell } from "./lead-table-simple";

/** Pastel count chip, with the lane's dot in the same ink. */
const HUE = {
  blue: "[--fg:#2263ae] [--tint:#e7f1ff] dark:[--fg:#9cc6f8] dark:[--tint:#2263ae40]",
  peach: "[--fg:#9a4f34] [--tint:#f9ece7] dark:[--fg:#efb49e] dark:[--tint:#9a4f3440]",
  aqua: "[--fg:#15756d] [--tint:#dff4f1] dark:[--fg:#86d8cf] dark:[--tint:#15756d40]",
  violet: "[--fg:#7147b5] [--tint:#f0ebff] dark:[--fg:#c7aef5] dark:[--tint:#7147b540]",
  gold: "[--fg:#94560f] [--tint:#fff1d7] dark:[--fg:#f1c37f] dark:[--tint:#94560f40]",
  rose: "[--fg:#9a2c5c] [--tint:#f9e6ee] dark:[--fg:#f4a3c4] dark:[--tint:#9a2c5c40]",
  mint: "[--fg:#146f4b] [--tint:#ddf6e8] dark:[--fg:#8be0b0] dark:[--tint:#146f4b40]",
  grey: "[--fg:#676673] [--tint:#eeecee] dark:[--fg:#cabec7] dark:[--tint:#67667340]",
} as const;

const STAGES: { status: string; label: string; hue: keyof typeof HUE }[] = [
  { status: "NEW", label: "New", hue: "blue" },
  { status: "NOT_CONNECTED", label: "Not Connected", hue: "peach" },
  { status: "CONTACT_NOT_CONNECTED", label: "Contact not Connected", hue: "peach" },
  { status: "CONTACTED", label: "Contacted", hue: "aqua" },
  { status: "QUALIFIED", label: "Qualified", hue: "violet" },
  { status: "PROPOSAL_SENT", label: "Proposal Sent", hue: "gold" },
  { status: "NEGOTIATION", label: "Negotiation", hue: "rose" },
  { status: "WON", label: "Won", hue: "mint" },
  { status: "LOST", label: "Lost", hue: "grey" },
];

function BoardCard({ lead }: { lead: LeadQueueRow }) {
  const { fullName, display } = displayFor(lead);
  const money = formatMoney(lead.estimatedValue);
  return (
    <li
      onClick={openLeadFromRow}
      className="cursor-pointer rounded-xl border border-border bg-card p-3.5 shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304] transition-[border-color,box-shadow] hover:border-primary/40 hover:shadow-[0_4px_12px_#32251e14]"
    >
      <div className="flex items-center gap-2.5">
        <LeadFace seed={lead.contact.id} name={fullName || display.primary} />
        <div className="min-w-0 leading-[1.35]">
          <Link
            href={`/leads/${lead.id}`}
            data-lead-link
            title={lead.title}
            className="tap-exempt block truncate rounded text-[14px] font-semibold tracking-[-0.018em] text-foreground hover:underline"
          >
            {display.primary}
          </Link>
          <p className="mt-[3px] truncate text-[12px] tabular-nums text-muted-foreground">{phoneText(lead.contact.phone) || display.secondaryName || "No phone number"}</p>
        </div>
      </div>
      <div className="my-3 flex items-center justify-between gap-2">
        <EventCell lead={lead} className="[&_[data-event-picture]]:hidden" />
        {money && <strong className="shrink-0 text-[13px] font-bold tabular-nums text-primary">{money}</strong>}
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <StatusPicker lead={lead} variant="soft" />
        </div>
        <div className="max-w-[45%] shrink-0">
          <Owner lead={lead} variant="row" />
        </div>
      </div>
      <div className="mt-3 flex min-h-11 items-center justify-between gap-2 border-t border-border pt-3">
        <NextAction lead={lead} variant="plain" />
        <CallLink lead={lead} soft className="pointer-coarse:size-10" />
      </div>
    </li>
  );
}

/** The same leads by stage. A card opens the lead, and its status can be changed on the card. */
export function LeadBoard({ board }: { board: NonNullable<LeadQueueData["board"]> }) {
  const byStatus = new Map(board.map((b) => [b.status, b]));
  const lanes = React.useRef<HTMLDivElement>(null);
  const slide = (by: 1 | -1) => {
    const width = lanes.current?.querySelector("section")?.offsetWidth ?? 280;
    lanes.current?.scrollBy({ left: by * (width + 12), behavior: "smooth" });
  };
  const step = "tap-exempt grid size-8 place-items-center rounded-lg border border-border bg-card text-muted-foreground hover:border-primary hover:text-primary max-md:size-10";
  return (
    <>
      <div className="flex items-center justify-between gap-2 pb-3 text-[12px] text-muted-foreground md:px-[18px]">
        <p>Press a status on a card to move the lead.</p>
        <div className="flex shrink-0 gap-[5px]">
          <button type="button" className={step} aria-label="Previous stages" title="Previous stages" onClick={() => slide(-1)}>
            <ArrowLeft className="size-4" aria-hidden />
          </button>
          <button type="button" className={step} aria-label="Next stages" title="Next stages" onClick={() => slide(1)}>
            <ArrowRight className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <div
        ref={lanes}
        role="group"
        aria-label="Leads by stage"
        className="flex snap-x snap-proximity items-stretch gap-3 overflow-x-auto overscroll-x-contain pb-3 [scrollbar-width:thin] md:scroll-px-3.5 md:px-3.5 md:pb-[18px]"
      >
        {STAGES.map((s) => {
          const items = byStatus.get(s.status)?.rows ?? [];
          const total = byStatus.get(s.status)?.total ?? 0;
          return (
            <section
              key={s.status}
              aria-label={`${s.label}, ${total}`}
              className={cn("flex-[1_0_86%] snap-start rounded-[13px] bg-border/60 p-[9px] md:flex-[1_0_clamp(265px,27cqw,332px)] md:bg-muted/45", HUE[s.hue])}
            >
              <h3 className="flex items-center gap-[7px] px-1 pb-[9px] pt-[3px] text-[13.5px] font-bold text-foreground">
                <span className="size-2 shrink-0 rounded-full bg-[var(--fg)]" aria-hidden />
                {s.label}
                <span className="rounded-[6px] bg-[var(--tint)] px-1.5 py-px text-[12px] tabular-nums text-[var(--fg)]">{total.toLocaleString("en-IN")}</span>
              </h3>
              {items.length === 0 ? (
                <p className="rounded-[9px] border border-dashed border-border py-[35px] text-center text-[12.5px] text-muted-foreground">No leads in this stage</p>
              ) : (
                <ul className="space-y-2.5">
                  {items.map((l) => (
                    <BoardCard key={l.id} lead={l} />
                  ))}
                </ul>
              )}
              {total > items.length && (
                <p className="px-1 pt-2.5 text-center text-[12px] text-muted-foreground">
                  First {items.length} of {total.toLocaleString("en-IN")}. Use List to see them all.
                </p>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
