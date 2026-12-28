import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Check } from "lucide-react";
import type { PipelineCounts } from "@/lib/crm/sales-dashboard.server";
import { overdueHref, untouchedHref, wonHref, plural } from "@/lib/crm/sales-dashboard";
import { shortRupees } from "@/components/finance/collections-parts";
import { cn } from "@/lib/utils";
import { Panel } from "./panel";

// ============================================================
// Needs a push: the few counts that mean somebody must act today. Each one
// opens the list it was counted from. The accountability rows exist only for
// the Head of Sales and management while that switch is on.
// ============================================================

interface Row {
  label: string;
  n: number;
  /** The figure printed: a count, or money. */
  text: string;
  href: string;
  /** Why it matters, in a few words. */
  why: string;
}

export function AttentionCard({
  pipeline,
  attention,
  wonUnpaid,
  overdueMoney,
  overduePayments,
  from,
  to,
  canOpenLeads,
  canOpenCollections,
  className,
}: {
  pipeline: PipelineCounts | null;
  attention: { waiting: number; acted: number; late: number; deleted: number } | null;
  wonUnpaid: number;
  overdueMoney: number | null;
  overduePayments: number | null;
  from: string;
  to: string;
  canOpenLeads: boolean;
  canOpenCollections: boolean;
  className?: string;
}) {
  const rows: Row[] = [];
  if (attention) {
    rows.push({ label: "Missed follow-ups waiting", n: attention.waiting, text: String(attention.waiting), href: "/sales/accountability#missed", why: attention.late > 0 ? `${attention.late} over a day · ${attention.acted} acted on today` : `${attention.acted} acted on today` });
  }
  if (pipeline && canOpenLeads) {
    rows.push({ label: "Follow-ups overdue", n: pipeline.overdue, text: String(pipeline.overdue), href: overdueHref(), why: "Open leads whose follow-up time has passed" });
    rows.push({ label: "Never contacted", n: pipeline.untouched, text: String(pipeline.untouched), href: untouchedHref(), why: "Open leads nobody has worked at all" });
  }
  if (overdueMoney !== null && canOpenCollections) {
    rows.push({ label: "Money overdue", n: overdueMoney, text: shortRupees(overdueMoney), href: "/collections#overdue", why: overduePayments ? plural(overduePayments, "payment") + " past their due day" : "No payment is late" });
  }
  if (canOpenLeads) {
    rows.push({ label: "Won, no payment", n: wonUnpaid, text: String(wonUnpaid), href: attention ? "/sales/accountability#unpaid" : wonHref(from, to), why: "Marked Won this month; not counted until money comes in" });
  }
  if (attention) {
    rows.push({ label: "Deleted leads to review", n: attention.deleted, text: String(attention.deleted), href: "/sales/accountability/deleted", why: "Nothing is erased until it is reviewed" });
  }
  const bad = rows.filter((r) => r.n > 0);

  return (
    <Panel icon={AlertTriangle} hue="rose" title="Needs a push" note={bad.length === 0 ? "All clear" : `${bad.length} of ${rows.length}`} id="attention" className={className}>
      {rows.length === 0 ? (
        <p className="text-body text-muted-foreground">Nothing to show for your role.</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {rows.map((r) => (
            <li key={r.label}>
              <Link href={r.href} className="group -mx-2 flex items-center gap-3 rounded-xl px-2 py-2 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-primary/60">
                <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", r.n > 0 ? "bg-rose-500/12 text-rose-600 dark:text-rose-300" : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300")} aria-hidden>
                  {r.n > 0 ? <AlertTriangle className="size-4" /> : <Check className="size-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-semibold text-foreground">{r.label}</span>
                  <span className="block truncate text-meta text-muted-foreground">{r.why}</span>
                </span>
                <span className={cn("numeric shrink-0 text-lede font-bold tabular-nums", r.n > 0 ? "text-rose-600 dark:text-rose-300" : "text-muted-foreground")}>{r.text}</span>
                <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
