"use client";

// ============================================================
// The lead page's "what to do next" line, under the 8-step tracker.
// ------------------------------------------------------------
// One row: a tone-coloured icon + label (from nextLeadAction, pure and
// tested) and at most one button. A "#step-N" target is a plain hash link
// (the step section opens and scrolls itself); anything else is a Next Link.
// When the action names a Step 2 field, the field is asked to open itself
// once the jump has settled. `inline` replaces the button with a one-tap
// control (the page passes the Lunch / Dinner slot picker).
// Viewers who can't act (cta null) see the line only.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { AlertTriangleIcon, ArrowRightIcon, CircleCheckBigIcon, HourglassIcon, InfoIcon, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { rejumpIfSameHash } from "@/app/(dashboard)/projects/_components/workflow-stepper";
import type { NextLeadAction } from "@/lib/sales/lead-journey";

const TONE: Record<NextLeadAction["tone"], { row: string; chip: string; text: string; icon: LucideIcon }> = {
  primary: { row: "bg-primary/5", chip: "bg-primary text-primary-foreground", text: "text-foreground", icon: ArrowRightIcon },
  warning: { row: "bg-warning/10", chip: "bg-warning/20 text-warning", text: "text-warning", icon: HourglassIcon },
  destructive: { row: "bg-destructive/10", chip: "bg-destructive text-white", text: "text-destructive", icon: AlertTriangleIcon },
  success: { row: "bg-success/10", chip: "bg-success text-white", text: "text-success", icon: CircleCheckBigIcon },
  muted: { row: "bg-muted/40", chip: "bg-muted text-muted-foreground", text: "text-muted-foreground", icon: InfoIcon },
};

export function NextStepBar({ action, inline }: { action: NextLeadAction; inline?: React.ReactNode }) {
  const tone = TONE[action.tone];
  const Icon = tone.icon;
  const cta = action.cta;

  function onClick() {
    if (!cta) return;
    if (cta.href.startsWith("#")) rejumpIfSameHash(cta.href);
    const field = action.focusField;
    if (field) {
      window.setTimeout(() => window.dispatchEvent(new CustomEvent("lead:focus-field", { detail: field })), 450);
    }
  }

  const variant = action.tone === "destructive" ? "destructive" : action.tone === "primary" ? "default" : "outline";
  const button = cta ? (
    <Button size="sm" variant={variant} asChild className="shrink-0">
      {cta.href.startsWith("#") ? (
        <a href={cta.href} onClick={onClick}>
          {cta.text}
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </a>
      ) : (
        <Link href={cta.href} onClick={onClick}>
          {cta.text}
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </Link>
      )}
    </Button>
  ) : null;

  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-4 py-3", tone.row)}>
      {/* Colour on the <p>, size on the span: tailwind-merge reads the custom
          text-body size as a colour and would drop it next to text-warning. */}
      <p className={cn("flex min-w-0 flex-1 basis-56 items-center gap-2.5", tone.text)}>
        <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full", tone.chip)} aria-hidden>
          <Icon className="size-3.5" strokeWidth={2.5} />
        </span>
        {/* Announced when it changes (e.g. after an inline Step 2 save). */}
        <span className="min-w-0 break-words text-body font-semibold" aria-live="polite">
          {action.label}
        </span>
      </p>
      {inline ?? button}
    </div>
  );
}
