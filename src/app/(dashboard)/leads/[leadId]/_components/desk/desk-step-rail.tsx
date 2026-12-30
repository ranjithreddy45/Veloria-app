"use client";

// The eight steps as a list beside the step cards. A row is a plain link to
// "#step-N": the step card opens and scrolls to itself, as it always has.

import { Check } from "lucide-react";

import { cn } from "@/lib/utils";
import { rejumpIfSameHash } from "@/app/(dashboard)/projects/_components/workflow-stepper";
import type { JourneyStep } from "@/lib/sales/lead-journey.types";

type RailStep = Pick<JourneyStep, "number" | "label" | "status" | "note" | "progress">;

export function DeskStepRail({ steps }: { steps: RailStep[] }) {
  const done = steps.filter((s) => s.status === "complete").length;
  return (
    <nav aria-label="Booking steps" className="surface-glass rounded-[22px] border border-border p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-copy font-semibold tracking-[-0.01em]">Booking steps</h2>
        <span className="text-detail font-semibold tabular-nums text-primary">
          {done} / {steps.length}
        </span>
      </div>
      <div className="mt-3 flex gap-1" aria-hidden>
        {steps.map((s) => (
          <span
            key={s.number}
            className={cn(
              "h-1 flex-1 rounded-full",
              s.status === "complete" ? "bg-primary" : s.status === "current" ? "bg-amber-500" : "bg-muted",
            )}
          />
        ))}
      </div>
      <ol className="mt-3 grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-1">
        {steps.map((s) => {
          const current = s.status === "current";
          const complete = s.status === "complete";
          return (
            <li key={s.number}>
              <a
                href={`#step-${s.number}`}
                onClick={() => rejumpIfSameHash(`#step-${s.number}`)}
                aria-current={current ? "step" : undefined}
                className={cn(
                  "flex items-start gap-2.5 rounded-xl px-2 py-2 transition-colors hover:bg-muted/60",
                  current && "bg-primary/5 ring-1 ring-inset ring-primary/15",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-meta font-semibold tabular-nums",
                    complete
                      ? "bg-primary/10 text-primary"
                      : current
                        ? "bg-primary text-primary-foreground"
                        : "border border-border text-muted-foreground",
                  )}
                  aria-hidden
                >
                  {complete ? <Check className="size-3.5" strokeWidth={3} /> : s.number}
                </span>
                <span className="min-w-0">
                  <span className={cn("block text-body font-medium leading-tight", current && "text-primary")}>
                    <span className="sr-only">
                      Step {s.number}, {complete ? "done" : current ? "current" : "not started"}:{" "}
                    </span>
                    {s.label}
                  </span>
                  {s.note ? (
                    <span className={cn("mt-0.5 block truncate text-meta", current ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>
                      {s.note}
                    </span>
                  ) : null}
                </span>
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
