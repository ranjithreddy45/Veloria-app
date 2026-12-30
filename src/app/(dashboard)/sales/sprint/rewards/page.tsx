import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Gem, Gift } from "lucide-react";
import { getIdentityProgress, getMyVelosTotal } from "@/actions/velos.actions";
import { HEADER_BUTTON, SprintHeader } from "@/components/crm/sprint/sprint-header";
import { requireSprint } from "@/lib/crm/sales-sprint.server";

// ============================================================
// Reward store (owner's design, 30 Dec 2026). The store has no rewards yet:
// what can be redeemed, at what price, on what budget and with whose approval
// is management's decision and has not been made. Until then this page shows
// the person's real Velos and says so plainly. It lists no reward, takes no
// request and promises nothing.
// ============================================================

export const metadata: Metadata = { title: "Reward store" };
export const dynamic = "force-dynamic";

export default async function RewardStorePage() {
  const { user } = await requireSprint();
  const [total, identity] = await Promise.all([getMyVelosTotal(), getIdentityProgress()]);
  const month = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", month: "long", year: "numeric" }).format(new Date());
  const manager = ["SUPER_ADMIN", "ADMIN", "SALES_HEAD"].includes(user.role);

  return (
    <div className="space-y-5 sm:space-y-6">
      <SprintHeader eyebrow={`${user.name || "You"} · ${month}`} title="Reward store.">
        <Link href="/sales/sprint/earn" className={HEADER_BUTTON}>
          Earn Velos
        </Link>
      </SprintHeader>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section aria-label="My Velos" className="relative isolate flex min-h-[200px] flex-col overflow-hidden rounded-[22px] bg-[#4b0c2d] p-5 text-white shadow-premium sm:p-8">
          <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(420px_240px_at_90%_0%,#c9a24b55,transparent_70%),linear-gradient(135deg,#5a1038,#3a0a24)]" />
          <p className="flex items-center gap-2 text-detail font-semibold uppercase tracking-[0.1em] text-gold-bright">
            <Gem className="size-4" aria-hidden />
            My Velos this month
          </p>
          <p className="numeric mt-4 text-[44px] font-bold leading-none tracking-[-0.03em]">{total.period.toLocaleString("en-IN")} V</p>
          <p className="mt-3 text-copy text-white/85">
            <span className="numeric font-semibold text-white">{total.lifetime.toLocaleString("en-IN")}</span> lifetime Velos{identity ? ` · ${identity.identity}` : ""}
          </p>
          <Link href="/performance/velos" className="mt-auto inline-flex min-h-10 w-fit items-center gap-1.5 rounded-lg pt-4 text-detail font-semibold text-white outline-none hover:underline focus-visible:ring-2 focus-visible:ring-white/70">
            Where they came from
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </section>

        <section aria-label="Rewards" className="flex flex-col items-start rounded-[22px] border border-dashed border-border bg-card p-6 shadow-card sm:p-8">
          <span className="grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary">
            <Gift className="size-5" aria-hidden />
          </span>
          <h2 className="mt-4 text-title font-semibold text-foreground">No rewards are set yet</h2>
          <p className="mt-1.5 max-w-xl text-body leading-relaxed text-muted-foreground">Management has not decided the rewards. Once they are set, each one will be listed here with what it takes to earn it. Nothing can be redeemed today.</p>
          {manager && (
            <div className="mt-5 w-full rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] p-4">
              <p className="text-detail font-semibold uppercase tracking-[0.08em] text-amber-800 dark:text-amber-300">Only managers see this</p>
              <p className="mt-1.5 text-body text-foreground">To open the store, three things need deciding:</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-muted-foreground">
                <li>The rewards, and what each one costs in Velos.</li>
                <li>The monthly budget.</li>
                <li>Who approves a request, and whether time off can be a reward (HR policy).</li>
              </ol>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
