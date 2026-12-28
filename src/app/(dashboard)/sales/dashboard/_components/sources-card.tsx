import Link from "next/link";
import { Megaphone } from "lucide-react";
import type { SourceRow } from "@/lib/crm/sales-dashboard.server";
import { createdHref, plural } from "@/lib/crm/sales-dashboard";
import { Panel } from "./panel";

// ============================================================
// Where this month's leads came from. Each bar opens that source's leads.
// Sources, the funnel and loss reasons in full are on Sales → Reports.
// ============================================================

const BAR = ["bg-emerald-500", "bg-gold", "bg-indigo-500", "bg-cyan-500", "bg-pink-500", "bg-amber-500", "bg-teal-500", "bg-blue-500"];

export function SourcesCard({ sources, total, from, to, canOpenLeads }: { sources: SourceRow[]; total: number; from: string; to: string; canOpenLeads: boolean }) {
  const max = Math.max(1, ...sources.map((s) => s.count));
  return (
    <Panel
      icon={Megaphone}
      hue="pink"
      title="New leads by source"
      note={
        <span>
          {canOpenLeads ? <Link href={createdHref(from, to)} className="font-semibold text-primary hover:underline">{plural(total, "lead")}</Link> : plural(total, "lead")} this month ·{" "}
          <Link href="/sales/reports" className="font-semibold text-primary hover:underline">Reports</Link>
        </span>
      }
    >
      {sources.length === 0 ? (
        <p className="text-body text-muted-foreground">No leads have come in this month yet.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">
          {sources.slice(0, 10).map((s, i) => {
            const row = "grid grid-cols-[7.5rem_1fr_auto] items-center gap-3 text-detail";
            const inner = (
              <>
                <span className="truncate font-medium text-foreground">{s.label}</span>
                <span className="h-2.5 overflow-hidden rounded-full bg-foreground/8">
                  <span className={`block h-full rounded-full ${BAR[i % BAR.length]}`} style={{ width: `${Math.max(3, Math.round((s.count / max) * 100))}%` }} />
                </span>
                <span className="numeric w-10 text-right font-semibold tabular-nums text-foreground">{s.count}</span>
              </>
            );
            return (
              <li key={s.source}>
                {canOpenLeads ? (
                  <Link href={createdHref(from, to, { source: s.source })} className={`${row} -mx-1.5 rounded-lg px-1.5 py-1 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary/60`}>
                    {inner}
                  </Link>
                ) : (
                  <div className={`${row} py-1`}>{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
