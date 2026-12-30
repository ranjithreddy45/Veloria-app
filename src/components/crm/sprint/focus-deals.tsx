import Link from "next/link";
import { ArrowRight, Gem } from "lucide-react";
import { gameMoney } from "@/lib/crm/dashboard-game";
import type { FocusDeal, FocusKind } from "@/lib/crm/sales-sprint";

// ============================================================
// "Three deals to focus on": one card each. The picture is decoration for the
// kind of move (not the customer's venue); every word on the card is read off
// the lead. The button opens the lead; nothing is changed from here.
// ============================================================

const LOOK: Record<FocusKind, { art: string; tag: string; action: string }> = {
  advance: { art: "/dashboard/sprint-advance.webp", tag: "bg-emerald-50 text-emerald-800", action: "Open the lead" },
  quiet: { art: "/dashboard/sprint-quiet.webp", tag: "bg-amber-50 text-amber-800", action: "Plan the call" },
  assist: { art: "/dashboard/sprint-assist.webp", tag: "bg-violet-50 text-violet-800", action: "Open the lead" },
  quote: { art: "/dashboard/sprint-quote.webp", tag: "bg-sky-50 text-sky-800", action: "Open the lead" },
};

export function FocusDeals({
  deals,
  owners,
  canOpenLeads,
  velos,
  listHref,
}: {
  deals: FocusDeal[];
  owners: Record<string, string>;
  canOpenLeads: boolean;
  /** Velos points as configured today; null = not set up, so nothing is promised. */
  velos: { advance: number | null; assist: boolean };
  listHref: string | null;
}) {
  if (deals.length === 0) return null;
  const title = deals.length === 1 ? "One deal to focus on" : deals.length === 2 ? "Two deals to focus on" : "Three deals to focus on";
  return (
    <section aria-label={title}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-title font-semibold text-foreground">{title}</h2>
        {listHref && (
          <Link href={listHref} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg text-detail font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60">
            All leads
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
      <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {deals.map((d) => {
          const look = LOOK[d.kind];
          const owner = d.lead.ownerId ? owners[d.lead.ownerId] : null;
          const points =
            velos.advance === null
              ? null
              : d.kind === "assist" && velos.assist
                ? `+${velos.advance} V for the owner when the advance is recorded · a share for a confirmed assist`
                : d.kind === "quote"
                  ? null
                  : `+${velos.advance} V when the advance is recorded`;
          return (
            <article key={d.lead.id} className="flex flex-col overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
              <div className="relative h-36 bg-[#4b0c2d] bg-cover bg-center" style={{ backgroundImage: `url(${look.art})` }}>
                <div aria-hidden className="absolute inset-0 bg-[linear-gradient(0deg,#2a0719d9,transparent_58%)]" />
                <span className={`absolute bottom-3 left-4 rounded-md px-2 py-1 text-detail font-bold ${look.tag}`}>{d.tag}</span>
                {d.lead.value !== null && <span className="numeric absolute bottom-2.5 right-4 text-title font-bold text-white">{gameMoney(d.lead.value)}</span>}
              </div>
              <div className="flex flex-1 flex-col p-5">
                <p className="flex items-center justify-between gap-3 text-detail font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  <span className="min-w-0 truncate">{d.lead.name}</span>
                  {owner && <span className="shrink-0 normal-case tracking-normal text-foreground">{owner}</span>}
                </p>
                <h3 className="mt-2.5 text-title font-semibold text-foreground">{d.title}</h3>
                <p className="mt-1.5 text-body leading-relaxed text-muted-foreground">{d.why}</p>
                {points && (
                  <p className="mt-3 flex items-start gap-2 text-detail font-semibold text-primary">
                    <Gem className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {points}
                  </p>
                )}
                <div className="mt-auto pt-4">
                  {canOpenLeads ? (
                    <Link
                      href={`/leads/${d.lead.id}`}
                      className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-body font-semibold text-primary-foreground shadow-sm outline-none transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2"
                    >
                      {look.action}
                      <ArrowRight className="size-4" aria-hidden />
                    </Link>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
