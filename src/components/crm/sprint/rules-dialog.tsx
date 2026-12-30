"use client";

import Link from "next/link";
import { ScrollText } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { HEADER_BUTTON } from "./sprint-header";

// ============================================================
// "Rules": how the sprint counts, in plain words. Every line is how the app
// works today; nothing here is a promise of a reward.
// ============================================================

export function RulesDialog({
  levels,
  velos,
}: {
  /** The month's four levels with their amounts; empty without a target. */
  levels: { name: string; amount: string; pct: number }[];
  /** Points as set in the app today; empty = none set. */
  velos: { label: string; points: number }[];
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className={HEADER_BUTTON}>
          <ScrollText className="size-4 text-muted-foreground" aria-hidden />
          Rules
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Sprint rules</DialogTitle>
          <DialogDescription>How this page counts. It only shows and suggests.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5 text-body text-foreground">
          <section>
            <h3 className="text-copy font-semibold">What counts as booked</h3>
            <p className="mt-1 text-muted-foreground">A booking counts when its first advance is recorded, in the month of that payment, without GST. A lead marked Won with no payment does not count yet.</p>
          </section>
          <section>
            <h3 className="text-copy font-semibold">The four levels</h3>
            <p className="mt-1 text-muted-foreground">Each level is a quarter of the month&rsquo;s target. Changing the target moves the levels with it.</p>
            {levels.length > 0 && (
              <ul className="mt-2 grid grid-cols-2 gap-2">
                {levels.map((l) => (
                  <li key={l.name} className="rounded-xl border border-border bg-muted/50 px-3 py-2">
                    <span className="block text-detail text-muted-foreground">
                      {l.name} · {l.pct}%
                    </span>
                    <span className="numeric text-copy font-bold">{l.amount}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="text-copy font-semibold">&ldquo;What if we close&hellip;&rdquo;</h3>
            <p className="mt-1 text-muted-foreground">A sum on the screen only. Ticking a deal saves nothing and changes no lead. It assumes every ticked deal closes at its quoted amount.</p>
          </section>
          <section>
            <h3 className="text-copy font-semibold">Deals to focus on</h3>
            <p className="mt-1 text-muted-foreground">Chosen from the open leads: the advance closest to hand, the biggest quotation gone quiet, and a teammate with no booking this month or a warm lead with no quotation.</p>
          </section>
          <section>
            <h3 className="text-copy font-semibold">Velos</h3>
            {velos.length > 0 ? (
              <ul className="mt-1 space-y-1 text-muted-foreground">
                {velos.map((v) => (
                  <li key={v.label} className="flex items-baseline justify-between gap-3">
                    <span>{v.label}</span>
                    <span className="numeric shrink-0 font-semibold text-primary">
                      {v.points > 0 ? "+" : ""}
                      {v.points} V
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-muted-foreground">No points are set yet.</p>
            )}
            <p className="mt-2 text-muted-foreground">
              Points are added by the app when the event is recorded. This page adds none.{" "}
              <Link href="/sales/sprint/earn" className="font-semibold text-primary hover:underline">
                All ways to earn
              </Link>
            </p>
          </section>
          <section>
            <h3 className="text-copy font-semibold">Rewards</h3>
            <p className="mt-1 text-muted-foreground">No reward is attached to a level yet. When management sets one, it will show here and in the Reward store.</p>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
