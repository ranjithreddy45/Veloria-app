import Link from "next/link";
import { CalendarClock, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TeamCloseLead } from "@/lib/crm/sales-game.server";
import { firstName, openHref, plural } from "@/lib/crm/sales-dashboard";
import { formatINR } from "@/lib/utils";
import { Panel } from "./panel";

// ============================================================
// Closest to closing: the team's leads a call could turn into a booking
// today, by the same rules as each person's own "Close today" list on the
// home page (a quotation waiting for an answer, a warm status, or an event
// soon; not worked today; no follow-up planned for later). Each opens the lead.
// ============================================================

export function CloseNext({ close, dayLabel }: { close: { items: TeamCloseLead[]; waiting: number; done: number }; dayLabel: string }) {
  const more = close.waiting - close.items.length;
  return (
    <Panel icon={CalendarClock} hue="emerald" title="Closest to closing" note={close.done > 0 ? `${close.done} worked today · ${dayLabel}` : dayLabel} id="close">
      {close.items.length === 0 ? (
        <p className="text-body text-muted-foreground">{close.done > 0 ? "Every lead on this list was worked today." : "Nothing is waiting to be closed. Qualify more leads to fill this list."}</p>
      ) : (
        <ol className="divide-y divide-border/60">
          {close.items.map((l) => (
            <li key={l.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <Link href={`/leads/${l.id}`} className="truncate text-body font-semibold text-foreground hover:underline">{l.name}</Link>
                  {/* A first name is about 28px wide. On a touch screen 8px of padding each
                      side makes it 44px to a thumb; the matching negative margin keeps it
                      where it was. */}
                  <Link href={openHref(l.ownerId)} className="text-meta text-muted-foreground hover:underline pointer-coarse:-mx-2 pointer-coarse:px-2">{firstName(l.ownerName)}</Link>
                </div>
                <p className="text-detail font-medium text-primary">
                  {l.step}
                  {l.quoteTotal !== null && <span className="tabular-nums">, {formatINR(Math.round(l.quoteTotal))}</span>}
                </p>
                <p className="text-meta text-muted-foreground max-sm:line-clamp-2 sm:truncate">{l.reasons.join(" · ")}</p>
              </div>
              {l.phone && (
                <Button asChild variant="outline" size="sm" className="shrink-0">
                  <a href={`tel:${l.phone}`} aria-label={`Call ${l.name}`}>
                    <Phone className="size-3.5" aria-hidden />
                    Call
                  </a>
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      {more > 0 && <p className="text-meta text-muted-foreground">{plural(more, "more lead")} qualify; the best {close.items.length} are listed.</p>}
    </Panel>
  );
}
