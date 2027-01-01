"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

// ============================================================
// PayrollSteps: the six steps of a month's payroll, as one line across the
// top of the payroll pages (the owner's design of 1 Jan 2027).
//
//   1 Attendance  ›  2 Compute  ›  3 Review  ›  4 Lock  ›  5 Disburse  ›  6 Paid
//
// Each step is a link to the page where it is done, so the line is also the
// way from one payroll page to the next. `current` is the step this page (or
// the latest run) is on; `done` lists steps that are really finished. Nothing
// is guessed: a page passes `done` only from data it already holds.
// ============================================================

export type PayrollStep = "attendance" | "compute" | "review" | "lock" | "disburse" | "paid";

const STEPS: { key: PayrollStep; label: string; href: string; hint: string }[] = [
  { key: "attendance", label: "Attendance", href: "/people/payroll/attendance-sheet", hint: "Finalise the month's attendance sheet" },
  { key: "compute", label: "Compute", href: "/people/payroll", hint: "Start a run and compute the payslips" },
  { key: "review", label: "Review", href: "/people/payroll", hint: "Check the payslip register" },
  { key: "lock", label: "Lock", href: "/people/payroll", hint: "Lock the run" },
  { key: "disburse", label: "Disburse", href: "/people/payroll/disbursement", hint: "Hold or release salaries and export the bank file" },
  { key: "paid", label: "Paid", href: "/people/payroll", hint: "Mark the run paid" },
];

export function PayrollSteps({
  current,
  done = [],
  className,
}: {
  current?: PayrollStep;
  done?: PayrollStep[];
  className?: string;
}) {
  // On a phone the line is wider than the screen and scrolls sideways inside
  // its own box: bring the current step into view (the box only, never the page).
  const ref = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const nav = ref.current;
    const at = nav?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!nav || !at || nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollLeft = Math.max(0, at.offsetLeft - (nav.clientWidth - at.offsetWidth) / 2);
  }, [current]);

  return (
    <nav
      ref={ref}
      aria-label="Monthly payroll steps"
      // `relative`: the hidden "(done)" words are absolutely placed, and without
      // it they sat outside this scrolling box and made a phone page scroll sideways.
      className={cn(
        "relative flex max-w-full items-center gap-[13px] overflow-x-auto overscroll-x-contain rounded-[13px] border border-border bg-card px-3 py-2 [scrollbar-width:none] sm:px-[17px] sm:py-[9px] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {STEPS.map((s, i) => {
        const isCurrent = s.key === current;
        const isDone = !isCurrent && done.includes(s.key);
        return (
          <Link
            key={s.key}
            href={s.href}
            title={s.hint}
            aria-current={isCurrent ? "step" : undefined}
            className={cn(
              "group flex min-h-10 flex-1 items-center gap-[9px] whitespace-nowrap rounded-[8px] text-[12px] outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-ring sm:text-[13px]",
              isCurrent ? "font-[690] text-primary" : "text-[#756e72] dark:text-muted-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "grid size-[25px] flex-none place-items-center rounded-full text-[12px] font-[650]",
                isCurrent
                  ? "bg-primary text-primary-foreground"
                  : isDone
                    ? "bg-[#e6f4ec] text-[#186a50] dark:bg-[#249a77]/20 dark:text-[#8fdcc3]"
                    : "bg-[#f4f2f1] dark:bg-white/10",
              )}
            >
              {i + 1}
            </span>
            {s.label}
            {isDone && <span className="sr-only">(done)</span>}
            {i < STEPS.length - 1 && <ChevronRight aria-hidden className="ml-auto size-[15px] text-[#bbaab0]" />}
          </Link>
        );
      })}
    </nav>
  );
}
