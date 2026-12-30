"use client";

// ============================================================
// The lead desk's tabs. Every tab's content is drawn by the server and stays
// on the page; this only chooses which one shows, so a half-typed note or an
// open step survives a look at another tab.
//
// Links elsewhere on the page keep working: "#step-7", "#lead-notes" and the
// like open the tab that holds them first. The chosen tab is kept in the
// address (?tab=) so a reload or a shared link opens the same one.
// ============================================================

import * as React from "react";

import { cn } from "@/lib/utils";
import { DESK_TAB_LABEL, isDeskTab, type DeskTab } from "@/lib/crm/lead-desk";

export interface DeskTabDef {
  key: DeskTab;
  /** A short count beside the name: "5/8", "5". */
  badge?: string | null;
}

/** The tab that holds the element the address points at, if it is on this page. */
function tabOfHash(): { tab: DeskTab; el: HTMLElement } | null {
  const id = decodeURIComponent(window.location.hash.slice(1));
  if (!id) return null;
  const el = document.getElementById(id);
  const panel = el?.closest<HTMLElement>("[data-desk-panel]");
  const tab = panel?.dataset.deskPanel;
  return el && isDeskTab(tab) ? { tab, el } : null;
}

export function DeskTabs({
  tabs,
  initial,
  header,
  panels,
}: {
  tabs: DeskTabDef[];
  initial: DeskTab;
  /** Who the lead is and the buttons; the tab bar sits under it in one card. */
  header: React.ReactNode;
  panels: Partial<Record<DeskTab, React.ReactNode>>;
}) {
  const [tab, setTab] = React.useState<DeskTab>(initial);
  const bar = React.useRef<HTMLDivElement>(null);

  // A link to something inside another tab: show that tab, then go to it.
  React.useLayoutEffect(() => {
    function follow() {
      const target = tabOfHash();
      if (!target) return;
      setTab(target.tab);
      // After the tab is showing (a hidden element cannot be scrolled to).
      requestAnimationFrame(() => {
        if (target.el.matches("[data-desk-panel]")) return;
        const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        target.el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
      });
    }
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  function pick(next: DeskTab) {
    setTab(next);
    // Keep the address in step without asking the server for the page again.
    // The hash goes, so the same in-page link works a second time.
    const url = new URL(window.location.href);
    if (next === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    url.hash = "";
    window.history.replaceState(window.history.state, "", url);
  }

  function onKey(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    const at = tabs.findIndex((t) => t.key === tab);
    const to =
      e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (at + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault();
    pick(tabs[to]!.key);
    bar.current?.querySelector<HTMLButtonElement>(`[data-tab="${tabs[to]!.key}"]`)?.focus();
  }

  return (
    <div className="space-y-4">
      <div className="surface-glass overflow-hidden rounded-[22px] border border-border">
        {header}
        <div
          ref={bar}
          role="tablist"
          aria-label="Lead sections"
          onKeyDown={onKey}
          className="lead-desk-tabs flex gap-1 overflow-x-auto border-t border-border px-3 sm:px-5"
        >
          {tabs.map((t) => {
            const on = t.key === tab;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`desk-tab-${t.key}`}
                data-tab={t.key}
                aria-selected={on}
                aria-controls={`desk-panel-${t.key}`}
                tabIndex={on ? 0 : -1}
                onClick={() => pick(t.key)}
                className={cn(
                  "-mb-px inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-3 text-body font-medium transition-colors sm:px-3",
                  on ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {DESK_TAB_LABEL[t.key]}
                {t.badge ? (
                  <span
                    className={cn(
                      "rounded-md px-1.5 py-0.5 text-meta font-semibold tabular-nums",
                      on ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {t.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {tabs.map((t) => (
        <div
          key={t.key}
          role="tabpanel"
          id={`desk-panel-${t.key}`}
          data-desk-panel={t.key}
          aria-labelledby={`desk-tab-${t.key}`}
          hidden={t.key !== tab}
          className="scroll-mt-24"
        >
          {panels[t.key]}
        </div>
      ))}
    </div>
  );
}
