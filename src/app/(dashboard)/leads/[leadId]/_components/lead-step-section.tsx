"use client";

// ============================================================
// One numbered step on the lead page (1 Lead Details … 8 Handover).
// ------------------------------------------------------------
// A collapsible Card with id="step-N". The header shows the number, the
// label, a status badge (Done / In progress / Waiting / Needs action /
// Up next / Not started), the step's one-line note and an optional figure
// (`meta`, e.g. the quotation total) at the right, outside the toggle button;
// the body is whatever the server page renders as children (so async server
// components such as LeadSiteVisits still work inside).
//
// Steps are never locked: every section can be opened. The current step is
// open by default; the others start collapsed. A link to "#step-N" (e.g. from
// the stepper) opens and scrolls to that section.
// ============================================================

import * as React from "react";
import { AlertTriangle, Check, ChevronDown, Hourglass, Info, Lock, MapPinOff, History } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type { JourneyStep } from "@/lib/sales/lead-journey.types";

export interface LeadStepSectionProps {
  step: Pick<JourneyStep, "number" | "label" | "status" | "note" | "advisory" | "noAccess" | "otherVenue" | "legacy" | "progress">;
  /** Open on first render. Defaults to `step.status === "current"`. */
  defaultOpen?: boolean;
  /** Optional decorative icon element (rendered, e.g. `<CalendarIcon />`), shown before the label. */
  icon?: React.ReactNode;
  className?: string;
  /** A short figure for the header's right side (e.g. the quotation total). Rendered
   *  outside the toggle button, so it may be anything. It stays on the header row at
   *  every width (on phones it may wrap within its own column), so a figure that
   *  appears after a save never pushes the step's content down by a whole line. */
  meta?: React.ReactNode;
  children: React.ReactNode;
}

type BadgeSpec = { label: string; className: string; icon?: React.ReactNode };

const WARN = "border-warning/20 bg-warning/10 text-warning";
const DANGER = "border-destructive/20 bg-destructive/10 text-destructive";

/** Done wins; a step under way says how; otherwise Up next (current) / Not started. */
function badgeFor(step: Pick<JourneyStep, "status" | "progress">): BadgeSpec {
  if (step.status === "complete") return { label: "Done", className: "border-success/20 bg-success/10 text-success" };
  if (step.progress === "waiting") return { label: "Waiting", className: WARN, icon: <Hourglass /> };
  if (step.progress === "blocked") return { label: "Needs action", className: DANGER, icon: <AlertTriangle /> };
  if (step.progress === "started") return { label: "In progress", className: WARN };
  if (step.status === "current") return { label: "Up next", className: "border-primary/20 bg-primary/10 text-primary" };
  return { label: "Not started", className: "border-border bg-muted text-muted-foreground" };
}

export function LeadStepSection({ step, defaultOpen, icon, className, meta, children }: LeadStepSectionProps) {
  const anchor = `step-${step.number}`;
  const [open, setOpen] = React.useState<boolean>(defaultOpen ?? step.status === "current");
  const ref = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  // "#step-N" in the URL (on load or when a stepper link is clicked) opens this
  // section and brings it into view. Reading the hash never writes anything.
  React.useEffect(() => {
    const timers: number[] = [];
    function sync() {
      if (typeof window === "undefined") return;
      if (window.location.hash === `#${anchor}`) {
        setOpen(true);
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        const bring = () => ref.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
        // After the content expands, so the scroll lands on the header. Focus
        // moves to the header (keyboard / screen-reader users land here too)
        // without a second scroll.
        requestAnimationFrame(() => {
          bring();
          triggerRef.current?.focus({ preventScroll: true });
        });
        // On phones the step list is a bottom sheet: closing it releases the
        // body scroll lock and restores the old scroll position, undoing the
        // jump above. Bring the section into view again once that has settled.
        timers.push(window.setTimeout(bring, 400));
      }
    }
    sync();
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [anchor]);

  const badge = badgeFor(step);
  const contentId = `${anchor}-content`;

  return (
    <Card
      ref={ref}
      id={anchor}
      className={cn(
        "scroll-mt-24 gap-0 overflow-hidden py-0",
        step.status === "current" && "ring-2 ring-primary/20",
        className,
      )}
    >
      <Collapsible open={open} onOpenChange={setOpen}>
        {/* Header: the toggle button, then `meta` (outside the button, so it may
            hold anything), then the chevron, all on one row. */}
        <div className="flex items-start transition-colors hover:bg-muted/40">
        <CollapsibleTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            aria-controls={contentId}
            className="flex min-w-0 flex-1 items-start gap-3 py-4 pl-4 pr-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 sm:pl-6"
          >
            <StepNumber number={step.number} status={step.status} />
            <span className="min-w-0 flex-1 space-y-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {icon && (
                  <span className="text-muted-foreground [&>svg]:size-4" aria-hidden>
                    {icon}
                  </span>
                )}
                <span className="text-copy font-semibold tracking-[-0.01em]">
                  <span className="sr-only">Step {step.number}: </span>
                  {step.label}
                </span>
                <Badge variant="outline" className={cn("font-medium", badge.icon && "gap-1", badge.className)}>
                  {badge.icon}
                  {badge.label}
                </Badge>
                {step.legacy && (
                  <Badge variant="outline" className="gap-1 border-sky-200 bg-sky-100 font-medium text-sky-800">
                    <History /> From quotation
                  </Badge>
                )}
                {step.noAccess && (
                  <Badge variant="outline" className="gap-1 font-medium text-muted-foreground">
                    <Lock /> No access
                  </Badge>
                )}
                {step.otherVenue && !step.noAccess && (
                  <Badge variant="outline" className="gap-1 font-medium text-muted-foreground">
                    <MapPinOff /> Another venue
                  </Badge>
                )}
              </span>
              {step.note && <span className="block break-words text-body text-muted-foreground">{step.note}</span>}
            </span>
          </button>
        </CollapsibleTrigger>
        {meta != null && meta !== false && (
          <div className="max-w-[40%] shrink-0 self-center break-words py-2 pl-1 text-right sm:max-w-none sm:pl-2 sm:pr-2">
            {meta}
          </div>
        )}
        {/* Decorative: the button above is the keyboard / screen-reader toggle. */}
        <span
          aria-hidden
          onClick={() => setOpen((o) => !o)}
          className="flex shrink-0 cursor-pointer self-stretch py-4 pl-1 pr-4 sm:pr-6"
        >
          <ChevronDown className={cn("mt-1 size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
        </span>
        </div>
        <CollapsibleContent id={contentId}>
          <div className="space-y-4 border-t px-4 py-4 sm:px-6">
            {step.advisory && (
              <p className="flex items-start gap-2 rounded-xl border border-warning/20 bg-warning/10 px-3 py-2 text-body text-warning">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{step.advisory}</span>
              </p>
            )}
            {children}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

function StepNumber({ number, status }: { number: number; status: JourneyStep["status"] }) {
  const base = "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums";
  if (status === "complete") {
    return (
      <span className={cn(base, "bg-success text-white")} aria-hidden>
        <Check className="size-3.5 animate-check-pop" strokeWidth={3} />
      </span>
    );
  }
  if (status === "current") {
    return (
      <span className={cn(base, "bg-primary text-primary-foreground ring-4 ring-primary/15")} aria-hidden>
        {number}
      </span>
    );
  }
  return (
    <span className={cn(base, "border border-border bg-card text-muted-foreground")} aria-hidden>
      {number}
    </span>
  );
}

/** Small muted panel for "No access" / "Not yet possible" / "Handled at another venue" states. */
export function StepNotice({
  tone = "muted",
  title,
  children,
}: {
  tone?: "muted" | "info" | "warning";
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border px-3 py-3",
        tone === "muted" && "border-dashed bg-muted/30 text-muted-foreground",
        tone === "info" && "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200",
        tone === "warning" && "border-warning/20 bg-warning/10 text-warning",
      )}
    >
      {/* Text size lives on the children, not in cn(): tailwind-merge treats
          the custom text-body size as a colour and would drop it. */}
      <p className="text-body font-medium">{title}</p>
      {children && <div className="mt-1 break-words text-body">{children}</div>}
    </div>
  );
}
