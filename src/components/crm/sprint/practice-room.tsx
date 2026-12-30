"use client";

import { useState } from "react";
import { Check, CircleDashed, Lightbulb, MessageSquareQuote, RotateCcw, X } from "lucide-react";
import { COACH_MIN_WORDS, COACH_SCENARIOS, COACH_SKILLS, coachFeedback, type CoachFeedback } from "@/lib/crm/sales-coach";

// ============================================================
// The practice room. Everything stays in this browser tab: a reply is checked
// here (lib/crm/sales-coach), never sent, saved or scored anywhere, and it
// earns no Velos. Leaving the page clears it.
// ============================================================

export function PracticeRoom() {
  const [key, setKey] = useState(COACH_SCENARIOS[0]!.key);
  const [turn, setTurn] = useState(0);
  const [reply, setReply] = useState("");
  const [feedback, setFeedback] = useState<CoachFeedback | null>(null);
  const scenario = COACH_SCENARIOS.find((s) => s.key === key)!;
  const line = scenario.turns[turn]!;

  const open = (k: string, t = 0) => {
    setKey(k);
    setTurn(t);
    setReply("");
    setFeedback(null);
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <section aria-label="Choose a conversation" className="rounded-[22px] border border-border bg-card p-5 shadow-card sm:p-6">
        <h2 className="text-lede font-semibold text-foreground">Choose a conversation</h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
          {COACH_SCENARIOS.map((s) => {
            const on = s.key === key;
            return (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => open(s.key)}
                  aria-pressed={on}
                  className={`flex min-h-12 w-full flex-col items-start rounded-xl border px-3.5 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/60 ${on ? "border-primary/50 bg-primary/[0.07]" : "border-border hover:bg-accent"}`}
                >
                  <span className={`text-copy font-semibold ${on ? "text-primary" : "text-foreground"}`}>{s.title}</span>
                  <span className="text-detail text-muted-foreground">{s.aim}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="flex flex-col gap-4">
        <section aria-label="Customer roleplay" className="rounded-[22px] border border-border bg-card p-5 shadow-card sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-detail font-semibold uppercase tracking-[0.08em] text-primary">
              Customer roleplay · {turn + 1} of {scenario.turns.length}
            </p>
            <button type="button" onClick={() => open(key)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-detail font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/60">
              <RotateCcw className="size-3.5" aria-hidden />
              Restart
            </button>
          </div>
          <p className="mt-1 text-detail text-muted-foreground">A made-up customer · {scenario.context}</p>
          <blockquote className="mt-3 flex gap-3 rounded-2xl bg-muted/60 p-4">
            <MessageSquareQuote className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
            <p className="text-copy font-medium leading-relaxed text-foreground">{line.customer}</p>
          </blockquote>
          <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2 text-detail text-foreground">
            <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
            <span>
              <span className="font-semibold">Before you reply.</span> {scenario.tip}
            </span>
          </p>

          <label htmlFor="coach-reply" className="mt-4 block text-detail font-semibold text-foreground">
            Your reply
          </label>
          <textarea
            id="coach-reply"
            value={reply}
            onChange={(e) => {
              setReply(e.target.value);
              setFeedback(null);
            }}
            rows={5}
            placeholder="Type what you would say to this customer, in English."
            className="mt-1.5 w-full rounded-xl border border-input bg-background px-3.5 py-3 text-copy text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30"
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFeedback(coachFeedback(reply))}
              disabled={reply.trim().length === 0}
              className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-body font-semibold text-primary-foreground shadow-sm outline-none transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Get feedback
            </button>
            <button
              type="button"
              onClick={() => {
                setReply(line.example);
                setFeedback(null);
              }}
              className="inline-flex min-h-11 items-center rounded-xl border border-border bg-card px-4 text-body font-semibold text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary/60"
            >
              Try an example
            </button>
            {feedback && !feedback.tooShort && turn + 1 < scenario.turns.length && (
              <button type="button" onClick={() => open(key, turn + 1)} className="inline-flex min-h-11 items-center rounded-xl px-3 text-body font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60">
                Next: the customer replies
              </button>
            )}
          </div>
          <p className="mt-3 text-detail text-muted-foreground">Practice only. Nothing is sent to a customer, nothing is saved, and no Velos are added.</p>
        </section>

        <section aria-label="Coach feedback" aria-live="polite" className="rounded-[22px] border border-border bg-card p-5 shadow-card sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lede font-semibold text-foreground">Coach feedback</h2>
            <span className="numeric rounded-full bg-primary/10 px-3 py-1 text-copy font-bold text-primary">{feedback && !feedback.tooShort ? feedback.score : "–"} / 5</span>
          </div>
          {feedback?.tooShort && <p className="mt-2 text-body text-amber-800 dark:text-amber-300">Write at least {COACH_MIN_WORDS} words so there is something to review.</p>}
          <ul className="mt-3 space-y-2">
            {(feedback && !feedback.tooShort ? feedback.skills : COACH_SKILLS.map((s) => ({ ...s, ok: null as boolean | null, note: "" }))).map((s) => (
              <li key={s.key} className="flex items-start gap-3 rounded-xl border border-border px-3.5 py-2.5">
                {s.ok === null ? (
                  <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                ) : s.ok ? (
                  <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label="Shown" />
                ) : (
                  <X className="mt-0.5 size-4 shrink-0 text-red-600" aria-label="Not shown" />
                )}
                <span className="min-w-0">
                  <span className="block text-body font-semibold text-foreground">{s.label}</span>
                  {s.note && <span className="block text-detail text-muted-foreground">{s.note}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
