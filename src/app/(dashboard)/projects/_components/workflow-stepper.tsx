"use client";

// ============================================================
// WorkflowStepper (Spec A) — a single animated 9-node stepper.
//  - One horizontal track; a 2px connector filled up to & incl. the current
//    node with the brand color, the rest muted.
//  - Complete = filled brand + white check; current = filled brand, larger,
//    soft ring/glow; upcoming = outlined circle + muted number.
//  - Labels in a second grid row, centered, two-line wrap with a fixed min-height.
//  - ≥1024px: even CSS-grid track. 640–1024px: horizontal scroll + scroll-snap,
//    current node auto-scrolled into view. <640px: compact bar + a Sheet that
//    expands the full (vertical) stepper.
//  - Motion (connector fill, check-pop, staggered entrance) is gated globally
//    by prefers-reduced-motion.
//  - a11y: <ol> with aria-current="step" + descriptive aria-labels per node.
// ============================================================

import * as React from "react";
import { Check, ChevronRight, ListChecks } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";

export type StepStatus = "complete" | "current" | "upcoming";
/**
 * `href` (optional): makes the node + label a link, e.g. "#step-3" to jump to a
 * section on the same page. Callers that don't pass it render exactly as before.
 */
export interface Step { key: string; label: string; status: StepStatus; href?: string }

/** Re-clicking a same-page hash link fires no hashchange; dispatch one so listeners still react. */
export function rejumpIfSameHash(href: string) {
  if (typeof window !== "undefined" && href.startsWith("#") && window.location.hash === href) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
}

function Node({ step, index, isLast }: { step: Step; index: number; isLast: boolean }) {
  const { status } = step;
  const base = "flex items-center justify-center rounded-full font-semibold tabular-nums transition-premium";
  if (status === "complete") {
    return (
      <span className={cn(base, "size-[22px] bg-primary text-primary-foreground")} aria-hidden>
        <Check className="size-3.5 animate-check-pop" strokeWidth={3} />
      </span>
    );
  }
  if (status === "current") {
    return (
      <span className={cn(base, "size-7 bg-primary text-primary-foreground text-xs ring-4 ring-primary/15")} aria-hidden>
        {index + 1}
      </span>
    );
  }
  return (
    <span className={cn(base, "size-[22px] border border-border bg-card text-meta text-muted-foreground")} aria-hidden>
      {index + 1}
    </span>
  );
}

export function WorkflowStepper({
  stages,
  currentIndex,
  gateMessage,
  className,
  doneCount,
  sheetTitle = "Workflow stages",
  fillMode = "current",
  footer,
}: {
  stages: Step[];
  currentIndex: number;
  onReopen?: (targetStageKey: string) => void;
  gateMessage?: string;
  className?: string;
  /**
   * Optional: steps done so far. When set, the phone bar fills by done/total and
   * reads "{done} of {n} done · Next: {current}" (steps there need not be done
   * in order). Omitted: "Stage {current} of {n}", as before.
   */
  doneCount?: number;
  /** Title of the phone step-list sheet. */
  sheetTitle?: string;
  /**
   * "current" (default): the desktop connector fills up to the current node.
   * "done": it fills through the unbroken run of complete nodes from the start.
   */
  fillMode?: "current" | "done";
  /** Rendered inside the card after the track / phone bar, before gateMessage. */
  footer?: React.ReactNode;
}) {
  const n = stages.length;
  const fillIndex =
    fillMode === "done"
      ? (() => {
          let i = -1;
          while (i + 1 < n && stages[i + 1].status === "complete") i++;
          return Math.max(0, i);
        })()
      : Math.max(0, currentIndex);
  const fillPct = n > 1 ? (fillIndex / (n - 1)) * 100 : 0;
  const phonePct = doneCount !== undefined && n > 0 ? (Math.min(Math.max(doneCount, 0), n) / n) * 100 : fillPct;
  const inset = `calc((100% / ${n}) / 2)`;
  const current = stages[currentIndex] ?? stages[stages.length - 1];

  const scrollRef = React.useRef<HTMLOListElement>(null);
  const currentRef = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    // Auto-center the current node when the track is horizontally scrollable.
    // Scrolls the track only: scrollIntoView would also scroll the page (e.g.
    // after a save moves "current", the whole page jumped back to the stepper).
    const ol = scrollRef.current;
    const li = currentRef.current;
    if (ol && li && ol.scrollWidth > ol.clientWidth) ol.scrollTo({ left: li.offsetLeft - (ol.clientWidth - li.offsetWidth) / 2 });
  }, [currentIndex]);

  function ariaLabel(s: Step, i: number) {
    return `Stage ${i + 1} of ${n}, ${s.label}, ${s.status}`;
  }
  // "Step" wording (the lead page, which passes doneCount): a linked stage is
  // announced once, by its link, not again by its <li>. Other callers keep
  // today's "Stage …" label on the <li> and no label on the link.
  const stepWording = doneCount !== undefined;
  const liLabel = (s: Step, i: number) => (stepWording && s.href ? undefined : ariaLabel(s, i));
  const linkLabel = (s: Step, i: number) =>
    stepWording ? `Step ${i + 1} of ${n}, ${s.label}, ${s.status === "complete" ? "done" : s.status}` : undefined;

  return (
    <Card className={cn("border-0", className)}>
      {/* ≥640px: full horizontal track (scrolls between 640–1024). */}
      <div className="hidden px-4 py-4 sm:block">
        <ol
          ref={scrollRef}
          className="relative grid snap-x-track overflow-x-auto pb-1"
          style={{ gridTemplateColumns: `repeat(${n}, minmax(84px, 1fr))` }}
        >
          {/* Connector track (behind nodes) */}
          <div aria-hidden className="pointer-events-none absolute top-[14px] h-0.5" style={{ left: inset, right: inset }}>
            <div className="h-full w-full rounded-full bg-muted" />
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width] duration-300 ease-out"
              style={{ width: `${fillPct}%` }}
            />
          </div>

          {stages.map((s, i) => (
            <li
              key={s.key}
              ref={i === currentIndex ? currentRef : undefined}
              aria-current={s.status === "current" ? "step" : undefined}
              aria-label={liLabel(s, i)}
              className="relative z-[1] flex snap-node flex-col items-center gap-2"
            >
              {(() => {
                const body = (
                  <>
                    <span
                      className="animate-node-in flex h-7 items-center"
                      style={{ animationDelay: `${i * 30}ms` }}
                    >
                      <Node step={s} index={i} isLast={i === n - 1} />
                    </span>
                    <span
                      className={cn(
                        "min-h-[2.4em] px-1 text-center text-detail leading-tight",
                        s.status === "upcoming" ? "font-normal text-muted-foreground" : "font-medium text-foreground",
                      )}
                    >
                      {s.label}
                    </span>
                  </>
                );
                return s.href ? (
                  <a
                    href={s.href}
                    onClick={() => rejumpIfSameHash(s.href!)}
                    aria-label={linkLabel(s, i)}
                    className="flex flex-col items-center gap-2 rounded-lg outline-none hover:[&>span:last-child]:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    {body}
                  </a>
                ) : (
                  body
                );
              })()}
            </li>
          ))}
        </ol>
      </div>

      {/* <640px: compact bar + expandable full stepper in a Sheet. */}
      <div className="px-4 py-3 sm:hidden">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out" style={{ width: `${phonePct}%` }} />
            </div>
            {/* The lead page's longer "… · Next: Handover to Events Team" may take two lines. */}
            <p className={cn("text-xs font-medium", doneCount === undefined ? "truncate" : "line-clamp-2")}>
              {doneCount === undefined
                ? <>Stage {Math.min(currentIndex + 1, n)} of {n} · {current?.label}</>
                : doneCount >= n
                  ? `All ${n} steps done`
                  : `${doneCount} of ${n} done · Next: ${current?.label}`}
            </p>
          </div>
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Show all stages" className="shrink-0">
                <ChevronRight className="size-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[80vh] overflow-y-auto">
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2"><ListChecks className="size-4" /> {sheetTitle}</SheetTitle>
              </SheetHeader>
              <ol className="space-y-3 px-4 pb-6">
                {stages.map((s, i) => (
                  <li key={s.key} aria-current={s.status === "current" ? "step" : undefined} aria-label={liLabel(s, i)} className="flex items-center gap-3">
                    {s.href ? (
                      <SheetClose asChild>
                        <a
                          href={s.href}
                          onClick={() => rejumpIfSameHash(s.href!)}
                          aria-label={linkLabel(s, i)}
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                        >
                          <Node step={s} index={i} isLast={i === n - 1} />
                          <span className={cn("text-sm", s.status === "upcoming" ? "text-muted-foreground" : "font-medium")}>{s.label}</span>
                        </a>
                      </SheetClose>
                    ) : (
                      <>
                        <Node step={s} index={i} isLast={i === n - 1} />
                        <span className={cn("text-sm", s.status === "upcoming" ? "text-muted-foreground" : "font-medium")}>{s.label}</span>
                      </>
                    )}
                  </li>
                ))}
              </ol>
            </SheetContent>
          </Sheet>
        </div>
      </div>

      {footer}

      {gateMessage && (
        <div className="mx-4 mb-4 flex items-start gap-2 rounded-lg bg-warning/12 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          <svg className="mt-px size-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span>{gateMessage}</span>
        </div>
      )}
    </Card>
  );
}
