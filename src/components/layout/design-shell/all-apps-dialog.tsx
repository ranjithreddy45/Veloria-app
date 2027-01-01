"use client";

// ============================================================
// Design shell — "All apps" (owner's design, 1 Jan 2027)
// ============================================================
//
// A large dialog: a search box, the areas with their page counts on the left,
// and the pages on the right, each with a pin. It lists exactly the pages
// today's menu and its "More" lists reach for the signed-in person (the areas
// come from src/config/menu-areas.ts, built on the already-filtered menu); its
// search also finds the pages hidden from the menu, as today's search does.
//
// Better than the drawing: a "Pinned" entry on the left, so the pinned pages
// can be seen and unpinned in one place (today's "All apps" has it too).

import { useRef, useState } from "react";
import Link from "next/link";
import { Dialog as DialogPrimitive } from "radix-ui";
import { BookMarked, CalendarDays, ChartNoAxesCombined, ClipboardList, Image as ImageIcon, Landmark, LayoutDashboard, LayoutGrid, Pin, Search, Settings, Target, Trophy, UsersRound, X, type LucideIcon } from "lucide-react";
import type { NavItem } from "@/config/navigation";
import { searchPages, type MenuArea, type MenuAreaKey } from "@/config/menu-areas";
import { MAX_PINS } from "@/lib/workspace/pins";
import { OpenCloseSound } from "@/components/motion/sound-runtime";
import { NavIcon } from "@/components/layout/app-sidebar";
import { appCount, appGroups, pageName, type AppEntry } from "./menu-model";

/** The design's icon for each area. */
const AREA_ICON: Record<MenuAreaKey, LucideIcon> = {
  home: LayoutDashboard,
  sales: ChartNoAxesCombined,
  bookings: CalendarDays,
  team: Trophy,
  ops: ClipboardList,
  people: UsersRound,
  catalog: BookMarked,
  finance: Landmark,
  insights: Target,
  workspace: ImageIcon,
  settings: Settings,
};

export type PinControl = { pinned: boolean; onToggle: () => void };
/** What the left column has chosen: everything, the pinned pages, or one area. */
export type AppsView = MenuAreaKey | "all" | "pinned";

function Entry({ entry, current, onOpen, pin }: { entry: AppEntry; current: boolean; onOpen: (href: string) => void; pin?: PinControl }) {
  const { item, name, sub } = entry;
  return (
    <li className="dsa-entry">
      <Link href={item.href} className="dsa-open tap-exempt" aria-current={current ? "page" : undefined} onClick={() => onOpen(item.href)}>
        <span className="dsa-tile" aria-hidden>
          <NavIcon name={item.icon} strokeWidth={2} />
        </span>
        <span className="dsa-name">
          <strong>{name}</strong>
          <small>{sub}</small>
        </span>
      </Link>
      {pin && (
        // Beside the link, never inside it: a button in a link is invalid and would also open the page.
        <button
          type="button"
          className="dsa-pin tap-exempt"
          aria-pressed={pin.pinned}
          aria-label={pin.pinned ? `Unpin ${name}` : `Pin ${name}`}
          title={pin.pinned ? "Unpin from the side menu" : "Pin to the side menu"}
          onClick={pin.onToggle}
        >
          <Pin fill={pin.pinned ? "currentColor" : "none"} aria-hidden />
        </button>
      )}
    </li>
  );
}

export function AllAppsDialog({
  open,
  onOpenChange,
  view,
  onViewChange,
  areas,
  searchAreas,
  pinned,
  activeHref,
  onNavigate,
  pinFor,
  opener: opener_ = () => null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The chosen area. Held by the menu, so a caller can open the dialog on one area. */
  view: AppsView;
  onViewChange: (view: AppsView) => void;
  /** The pages the menu shows for this person, by area. */
  areas: MenuArea[];
  /** What search looks through: `areas` plus the pages hidden from the menu. */
  searchAreas: MenuArea[];
  pinned: NavItem[];
  /** The page the person is on, if it is one of these. */
  activeHref: string | null;
  onNavigate: (href: string) => void;
  pinFor: (item: NavItem) => PinControl | undefined;
  /** What had focus when the dialog was opened (the sidebar's button, the top bar's grid button): focus goes back there on close. */
  opener?: () => HTMLElement | null;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  const groups = appGroups(areas);
  const total = appCount(groups);
  // A pinned page may be one the menu hides (pinned from search): its name and group come from the full list.
  const allEntries = new Map<string, AppEntry>();
  for (const e of [...groups, ...appGroups(searchAreas)].flatMap((g) => g.entries)) if (!allEntries.has(e.item.href)) allEntries.set(e.item.href, e);
  const searching = query.trim().length > 0;
  const found = searching ? searchPages(searchAreas, query) : [];
  // An area the menu does not list (asked for from outside) shows everything.
  const cat: AppsView = view === "all" || view === "pinned" || groups.some((g) => g.key === view) ? view : "all";
  const shown = cat === "all" ? groups : groups.filter((g) => g.key === cat);

  const change = (next: boolean) => {
    if (!next) setQuery("");
    onOpenChange(next);
  };
  const go = (href: string) => {
    onNavigate(href);
    change(false);
  };
  const pick = (next: AppsView) => {
    onViewChange(next);
    resultsRef.current?.scrollTo({ top: 0 });
  };

  // Search results keep the design's grouping: one heading per area.
  const foundByArea = new Map<MenuAreaKey, { label: string; entries: AppEntry[] }>();
  for (const r of found) {
    const g = foundByArea.get(r.area.key) ?? { label: r.area.label, entries: [] };
    g.entries.push({ item: r.item, name: pageName(r.item.title, r.group), sub: r.group && r.group !== r.area.label ? r.group : r.area.label });
    foundByArea.set(r.area.key, g);
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={change}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dsa-overlay" />
        <DialogPrimitive.Content
          className="dsa"
          onCloseAutoFocus={(e) => {
            // The dialog is opened by an event as well as by a button, so it
            // has no trigger of its own for Radix to hand focus back to.
            const opener = opener_();
            if (opener && opener.isConnected) {
              e.preventDefault();
              opener.focus();
            }
          }}
          onOpenAutoFocus={(e) => {
            // With a keyboard: start typing at once. On a touch screen that
            // would throw the on-screen keyboard over the list, so the dialog
            // itself takes focus there.
            if (window.matchMedia("(pointer: coarse)").matches) return;
            e.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <OpenCloseSound />
          <header className="dsa-head">
            <div>
              <p className="dsa-eyebrow">
                {total} {total === 1 ? "page" : "pages"} · {groups.length} {groups.length === 1 ? "area" : "areas"}
              </p>
              <DialogPrimitive.Title className="dsa-title">All apps</DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">Every page you can open, by area. Type to search, or pin a page to keep it in the side menu.</DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close className="dsa-x tap-exempt" aria-label="Close" title="Close">
              <X className="size-[18px]" aria-hidden />
            </DialogPrimitive.Close>
          </header>

          <div className="dsa-search">
            <label className="dsa-field">
              <Search aria-hidden />
              <span className="sr-only">Find a page or area</span>
              <input ref={inputRef} type="search" className="tap-exempt" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a page or area" autoComplete="off" spellCheck={false} />
            </label>
          </div>

          <div className="dsa-body">
            {!searching && (
              <nav className="dsa-nav" aria-label="Areas">
                <button type="button" className="dsa-cat tap-exempt" aria-pressed={cat === "all"} onClick={() => pick("all")}>
                  <LayoutGrid aria-hidden />
                  All areas
                  <small>{total}</small>
                </button>
                <button type="button" className="dsa-cat tap-exempt" aria-pressed={cat === "pinned"} onClick={() => pick("pinned")}>
                  <Pin aria-hidden />
                  Pinned
                  <small>{pinned.length}</small>
                </button>
                {groups.map((g) => {
                  const Icon = AREA_ICON[g.key];
                  return (
                    <button key={g.key} type="button" className="dsa-cat tap-exempt" aria-pressed={cat === g.key} onClick={() => pick(g.key)}>
                      <Icon aria-hidden />
                      {g.label}
                      <small>{g.entries.length}</small>
                    </button>
                  );
                })}
              </nav>
            )}

            <div className="dsa-results" ref={resultsRef}>
              {searching ? (
                found.length === 0 ? (
                  <p className="dsa-note" role="status">
                    No page matches “{query.trim()}”. Check the spelling, or clear the search and pick an area.
                  </p>
                ) : (
                  [...foundByArea.entries()].map(([key, g]) => (
                    <section key={key} aria-label={g.label}>
                      <h3 className="dsa-group-title">{g.label}</h3>
                      <ul className="dsa-list">
                        {g.entries.map((e) => (
                          <Entry key={e.item.href} entry={e} current={activeHref === e.item.href} onOpen={go} pin={pinFor(e.item)} />
                        ))}
                      </ul>
                    </section>
                  ))
                )
              ) : cat === "pinned" ? (
                <section aria-label="Pinned">
                  <h3 className="dsa-group-title">Pinned</h3>
                  {pinned.length === 0 ? (
                    <p className="dsa-note">
                      Nothing pinned yet. Press the pin beside any page to keep it in the side menu, under “Pinned”. You can pin up to {MAX_PINS} pages.
                    </p>
                  ) : (
                    <ul className="dsa-list">
                      {pinned.map((item) => (
                        <Entry key={item.href} entry={allEntries.get(item.href) ?? { item, name: item.title, sub: "Pinned" }} current={activeHref === item.href} onOpen={go} pin={pinFor(item)} />
                      ))}
                    </ul>
                  )}
                </section>
              ) : (
                shown.map((g) => (
                  <section key={g.key} aria-label={g.label}>
                    <h3 className="dsa-group-title">{g.label}</h3>
                    <ul className="dsa-list">
                      {g.entries.map((e) => (
                        <Entry key={e.item.href} entry={e} current={activeHref === e.item.href} onOpen={go} pin={pinFor(e.item)} />
                      ))}
                    </ul>
                  </section>
                ))
              )}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
