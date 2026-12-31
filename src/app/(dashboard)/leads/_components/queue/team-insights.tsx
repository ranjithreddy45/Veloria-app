"use client";

import * as React from "react";
import { ChartNoAxesCombined } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { LeadQueueData } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { TeamStrip } from "./team-strip";
import { useQueueNav } from "./use-queue-nav";

const OPEN_EVENT = "leads:insights";

/** The button sits in the page header and the panel inside the list, so a window event joins them. */
export function openTeamInsights() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export function TeamInsightsButton({ label = "Team insights", className }: { label?: string; className?: string }) {
  return (
    <button type="button" data-insights-button aria-haspopup="dialog" aria-label={label} title={label} onClick={openTeamInsights} className={cn("tap-exempt", className)}>
      <ChartNoAxesCombined className="size-4 shrink-0" aria-hidden />
      <span className="max-sm:hidden">{label}</span>
    </button>
  );
}

/** The team's numbers (or your own month), over the list. Pressing a number shows its leads. */
export function TeamInsightsPanel({ data, yourDay }: { data: LeadQueueData; yourDay?: React.ReactNode }) {
  const { current, go } = useQueueNav();
  // Links elsewhere open this page with ?by=person to show the table, so they open the panel.
  const [open, setOpen] = React.useState(data.team.by !== null);
  const [by, setBy] = React.useState(data.team.by);
  // The browser's Back button can return to such an address too.
  if (by !== data.team.by) {
    setBy(data.team.by);
    if (by === null) setOpen(true);
  }
  const toList = React.useRef(false);
  const opener = React.useRef<Element | null>(null);

  React.useEffect(() => {
    const show = () => {
      opener.current = document.activeElement;
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);

  function onOpenChange(next: boolean) {
    setOpen(next);
    // Or the panel would open by itself on the next visit to this address.
    if (!next && current().has("by")) go({ by: null, page: current().get("page") }, "replace");
  }

  const team = data.manages && data.scope === "all";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "block bg-card max-sm:bottom-0 max-sm:top-auto max-sm:max-h-[92dvh] max-sm:max-w-none max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[max(1rem,env(safe-area-inset-bottom))]",
          team ? "sm:max-w-5xl" : "sm:max-w-2xl",
        )}
        onCloseAutoFocus={(e) => {
          // Back to what opened it. A menu item has gone by now, so the header button stands in for it.
          e.preventDefault();
          const from = opener.current;
          const back = from instanceof HTMLElement && from !== document.body && from.isConnected ? from : document.querySelector<HTMLElement>("[data-insights-button]");
          back?.focus({ preventScroll: true });
          // Once the page can scroll again.
          if (!toList.current) return;
          toList.current = false;
          document.getElementById("lead-list")?.scrollIntoView({ block: "start", behavior: "smooth" });
        }}
      >
        <DialogHeader className="mb-4 gap-1.5 pr-10 text-left">
          <DialogTitle>{data.manages ? "Team insights" : "My insights"}</DialogTitle>
          <DialogDescription>{team ? "Press a number to see its leads." : "Your day and your month."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          {/* Keyed: it comes from the server page, and React asks for one in development. */}
          <React.Fragment key="day">{yourDay}</React.Fragment>
          <TeamStrip
            data={data}
            onOpened={() => {
              toList.current = true;
              setOpen(false);
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
