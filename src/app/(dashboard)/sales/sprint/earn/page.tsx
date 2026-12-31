import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Gem } from "lucide-react";
import { getMyVelosTotal } from "@/actions/velos.actions";
import { HEADER_BUTTON, SprintHeader } from "@/components/crm/sprint/sprint-header";
import { requireSprint } from "@/lib/crm/sales-sprint.server";
import { prisma } from "@/lib/prisma";

// ============================================================
// Earn Velos (owner's design, 30 Dec 2026): every way the app adds Velos
// today, read from the app's own point settings (VelosConfig). Not the
// design's sample list: what is shown here is what is actually awarded.
// ============================================================

export const metadata: Metadata = { title: "Earn Velos" };
export const dynamic = "force-dynamic";

const GROUPS: { key: string; title: string; note: string }[] = [
  { key: "pipeline", title: "Moving a deal forward", note: "Once for each deal at each step." },
  { key: "lead_sla", title: "Answering leads fast", note: "For each new lead." },
  { key: "finance", title: "Collecting payments", note: "For each payment." },
  { key: "ops", title: "Event work", note: "For each task or event." },
  { key: "peer", title: "Helping the team", note: "From colleagues." },
  { key: "recovery", title: "Quests", note: "Set by management." },
];
/** Rows whose points are worked out each time, not fixed. */
const VARIES: Record<string, string> = { assist_credit: "a share of the close", quest_reward: "set per quest" };

export default async function EarnVelosPage() {
  const { user } = await requireSprint();
  const [rows, total] = await Promise.all([
    prisma.velosConfig.findMany({ orderBy: [{ points: "desc" }, { label: "asc" }], select: { eventType: true, points: true, label: true, category: true } }).catch(() => []),
    getMyVelosTotal(),
  ]);
  const admin = user.role === "SUPER_ADMIN" || user.role === "ADMIN";
  const groups = GROUPS.map((g) => ({ ...g, rows: rows.filter((r) => r.category === g.key) })).filter((g) => g.rows.length > 0);
  const other = rows.filter((r) => !GROUPS.some((g) => g.key === r.category));
  if (other.length > 0) groups.push({ key: "other", title: "Other", note: "", rows: other });

  return (
    <div className="space-y-5 sm:space-y-6">
      <SprintHeader eyebrow={`${user.name || "You"} · How points are added`} title="Earn Velos.">
        <Link href="/sales/sprint/rewards" className={HEADER_BUTTON}>
          Reward store
        </Link>
      </SprintHeader>

      <section aria-label="My Velos" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[22px] border border-border bg-card p-5 shadow-card sm:p-6">
        <div className="flex items-center gap-4">
          <span className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground">
            <Gem className="size-6" aria-hidden />
          </span>
          <div>
            <p className="numeric text-[30px] font-bold leading-none tracking-[-0.02em] text-foreground">{total.period.toLocaleString("en-IN")} V</p>
            <p className="mt-1.5 text-detail text-muted-foreground">
              this month · <span className="numeric">{total.lifetime.toLocaleString("en-IN")}</span> lifetime
            </p>
          </div>
        </div>
        <Link href="/performance/velos" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg text-body font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60">
          {admin ? "My Velos and point settings" : "My Velos"}
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </section>

      {groups.length === 0 ? (
        <div className="rounded-[22px] border border-dashed border-border bg-card p-8 text-center">
          <p className="text-lede font-semibold text-foreground">No points are set yet</p>
          <p className="mx-auto mt-1.5 max-w-md text-body text-muted-foreground">An admin sets the points on the Velos page. Once set, every way to earn shows here.</p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map((g) => (
            <section key={g.key} aria-label={g.title} className="rounded-[22px] border border-border bg-card p-5 shadow-card sm:p-6">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-lede font-semibold text-foreground">{g.title}</h2>
                {g.note && <span className="text-detail text-muted-foreground">{g.note}</span>}
              </div>
              <ul className="mt-2 divide-y divide-border">
                {g.rows.map((r) => (
                  <li key={r.eventType} className="flex items-center justify-between gap-4 py-2.5">
                    <span className="min-w-0 text-body text-foreground">{r.label}</span>
                    {VARIES[r.eventType] && r.points === 0 ? (
                      <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-detail font-semibold text-muted-foreground">{VARIES[r.eventType]}</span>
                    ) : (
                      <span className={`numeric shrink-0 rounded-full px-2.5 py-1 text-detail font-bold ${r.points < 0 ? "bg-red-500/12 text-red-700 dark:text-red-300" : "bg-primary/10 text-primary"}`}>
                        {r.points > 0 ? "+" : r.points < 0 ? "−" : ""}
                        {Math.abs(r.points)} V
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <p className="border-t border-border pt-4 text-detail text-muted-foreground">The app adds Velos by itself when the event is recorded: nobody claims them. Points for a sale are taken back if the booking is cancelled or refunded.</p>
    </div>
  );
}
