"use client";

// ============================================================
// Split menu — the owner's "B · Split menu" (30 Dec 2026)
// ============================================================
//
// A strip of big icons, one per area, and a panel beside it with the chosen
// area's pages. Shown in place of AppSidebar while the `split_menu` switch is
// on. It draws the SAME filtered menu AppSidebar draws (switches, permissions,
// venue scope), re-grouped by src/config/menu-areas.ts, so it offers exactly
// the pages the old menu does. Its search also finds the pages hidden from
// both (HIDDEN_MENU_HREFS). Pins are the same store as the old menu's.
//
// It sits inside the shared <Sidebar>, so the top bar's menu button, the
// remembered open/closed state and the phone drawer all work unchanged:
// "closed" keeps the strip and hides the panel.

import { useCallback, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, ChevronRight, Gem, LayoutGrid, LogOut, PanelLeftClose, Search, Smartphone, Star, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import "./split-menu.css";
import { signOutSafely } from "@/lib/client-auth";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePermissions } from "@/hooks/use-permissions";
import { sidebarNavigation, filterNavigationByPermissions, applyHrOpsMenu, type HrOpsMenu, type NavItem } from "@/config/navigation";
import { blocksOf, buildMenuAreas, linksOf, pagesOf, placeOf, railAreas, searchPages, type MenuArea, type MenuAreaKey } from "@/config/menu-areas";
import { HIDE_NOTHING } from "@/config/nav-more-tools";
import { MAX_PINS, flattenPinnable, resolvePins } from "@/lib/workspace/pins";
import { useWorkspacePins } from "@/lib/workspace/use-workspace-pins";
import { Sidebar, useSidebar } from "@/components/ui/sidebar";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { NavIcon, ROLE_LABELS } from "@/components/layout/app-sidebar";

/** A short list leaves room for the venue picture under it. */
const ARCH_MAX_ROWS = 7;

type Pin = { pinned: boolean; onToggle: () => void };

// ---- One page row ---------------------------------------------------------

function PageRow({ item, depth = 0, on, onNavigate, pin }: { item: NavItem; depth?: 0 | 1; on: boolean; onNavigate: (href: string) => void; pin?: Pin }) {
  return (
    <li className="sm-slot">
      <Link href={item.href} onClick={() => onNavigate(item.href)} className="sm-row" data-on={on} data-depth={depth} aria-current={on ? "page" : undefined}>
        <NavIcon name={item.icon} className="sm-row-icon size-[18px]" strokeWidth={1.9} aria-hidden />
        <span className="sm-row-text">{item.title}</span>
      </Link>
      {pin && (
        // A sibling of the link, never inside it: a button in a link is invalid and would also navigate.
        <button
          type="button"
          className="sm-star"
          data-pinned={pin.pinned}
          aria-pressed={pin.pinned}
          aria-label={pin.pinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
          title={pin.pinned ? "Unpin" : "Pin"}
          onClick={pin.onToggle}
        >
          <Star className="size-[15px]" fill={pin.pinned ? "currentColor" : "none"} aria-hidden />
        </button>
      )}
    </li>
  );
}

// ---- A group of pages with a heading that folds ---------------------------

function PageGroup({
  id,
  title,
  entries,
  open,
  on,
  onToggle,
  activeHref,
  onNavigate,
  pinFor,
}: {
  id: string;
  title: string;
  entries: NavItem[];
  open: boolean;
  on: boolean;
  onToggle: () => void;
  activeHref: string | null;
  onNavigate: (href: string) => void;
  pinFor: (item: NavItem) => Pin | undefined;
}) {
  const listId = `sm-group-${id.replace(/[^a-z0-9]+/gi, "-")}`;
  return (
    <div>
      <button type="button" className="sm-group" data-on={on} aria-expanded={open} aria-controls={listId} onClick={onToggle}>
        <span>{title}</span>
        <ChevronRight className="sm-group-caret size-3.5" aria-hidden />
      </button>
      {open && (
        <ul id={listId} className="sm-list">
          {entries.flatMap(linksOf).map(({ item, depth }) => (
            <PageRow key={item.href} item={item} depth={depth} on={activeHref === item.href} onNavigate={onNavigate} pin={pinFor(item)} />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- The panel's list for one area ----------------------------------------

function AreaPages({
  area,
  activeHref,
  openGroups,
  onToggleGroup,
  onNavigate,
  pinFor,
}: {
  area: MenuArea;
  activeHref: string | null;
  openGroups: Record<string, boolean>;
  onToggleGroup: (id: string, next: boolean) => void;
  onNavigate: (href: string) => void;
  pinFor: (item: NavItem) => Pin | undefined;
}) {
  const holds = (entry: NavItem) => activeHref !== null && linksOf(entry).some((l) => l.item.href === activeHref);
  const groups = area.items.filter((e) => e.children?.length);
  const leaves = area.items.filter((e) => !e.children?.length);
  // One group and nothing else: its heading would only repeat the panel's title.
  const flat = groups.length === 1 && leaves.length === 0;
  const anyOn = area.items.some(holds);
  const moreId = `more:${area.key}`;
  const moreOn = area.more.some(holds);

  return (
    <>
      {leaves.length > 0 && (
        <ul className="sm-list">
          {leaves.map((item) => (
            <PageRow key={item.href} item={item} on={activeHref === item.href} onNavigate={onNavigate} pin={pinFor(item)} />
          ))}
        </ul>
      )}
      {flat ? (
        <ul className="sm-list">
          {linksOf(groups[0]!).map(({ item, depth }) => (
            <PageRow key={item.href} item={item} depth={depth} on={activeHref === item.href} onNavigate={onNavigate} pin={pinFor(item)} />
          ))}
        </ul>
      ) : (
        groups.map((group, i) => {
          const on = holds(group);
          // Open: the group you are in; else the one the menu marks, or the first.
          const open = openGroups[group.href] ?? (on || (!anyOn && (group.defaultOpen === true || i === 0)));
          return (
            <PageGroup
              key={group.href}
              id={group.href}
              title={group.title}
              entries={[group]}
              open={open}
              on={on}
              onToggle={() => onToggleGroup(group.href, !open)}
              activeHref={activeHref}
              onNavigate={onNavigate}
              pinFor={pinFor}
            />
          );
        })
      )}
      {area.more.length > 0 && (
        <PageGroup
          id={moreId}
          title="More"
          entries={area.more}
          open={openGroups[moreId] ?? moreOn}
          on={moreOn}
          onToggle={() => onToggleGroup(moreId, !(openGroups[moreId] ?? moreOn))}
          activeHref={activeHref}
          onNavigate={onNavigate}
          pinFor={pinFor}
        />
      )}
    </>
  );
}

// ---- All apps --------------------------------------------------------------

function AllApps({
  open,
  onOpenChange,
  areas,
  searchAreas,
  pinned,
  activeHref,
  onNavigate,
  pinFor,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  areas: MenuArea[];
  /** What search looks through: `areas` plus the pages hidden from the menu. */
  searchAreas: MenuArea[];
  pinned: NavItem[];
  activeHref: string | null;
  onNavigate: (href: string) => void;
  pinFor: (item: NavItem) => Pin | undefined;
}) {
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<MenuAreaKey | "all" | "pinned">("all");
  const results = searchPages(searchAreas, query);
  const searching = query.trim().length > 0;
  const shown = cat === "all" || cat === "pinned" ? areas : areas.filter((a) => a.key === cat);
  const go = (href: string) => {
    onNavigate(href);
    onOpenChange(false);
  };
  const change = (next: boolean) => {
    if (!next) {
      setQuery("");
      setCat("all");
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="sm-apps flex h-[min(46rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden bg-card p-0 sm:max-w-4xl sm:p-0">
        <div className="flex-none border-b border-[color:var(--sm-line)] px-5 pb-4 pt-5 sm:px-7">
          <DialogTitle className="sm-apps-title">All apps</DialogTitle>
          <DialogDescription className="sr-only">Every page you can open, grouped by area. Type to search.</DialogDescription>
          <label className="sm-apps-search mt-4">
            <Search className="size-[18px] flex-none" aria-hidden />
            <span className="sr-only">Find a page</span>
            <input className="no-ring" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a page" autoComplete="off" spellCheck={false} />
          </label>
        </div>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {!searching && (
            <div className="flex flex-none gap-1 overflow-x-auto border-b border-[color:var(--sm-line)] px-3 py-2 sm:w-56 sm:flex-col sm:overflow-y-auto sm:overflow-x-hidden sm:border-b-0 sm:border-r sm:py-4" role="tablist" aria-label="Areas">
              <button type="button" role="tab" aria-selected={cat === "all"} className="sm-apps-cat" data-on={cat === "all"} onClick={() => setCat("all")}>
                <LayoutGrid className="size-[17px] flex-none" aria-hidden />
                Everything
              </button>
              <button type="button" role="tab" aria-selected={cat === "pinned"} className="sm-apps-cat" data-on={cat === "pinned"} onClick={() => setCat("pinned")}>
                <Star className="size-[17px] flex-none" aria-hidden />
                Pinned
                <span className="sm-apps-count">{pinned.length}</span>
              </button>
              {areas.map((a) => (
                <button key={a.key} type="button" role="tab" aria-selected={cat === a.key} className="sm-apps-cat" data-on={cat === a.key} onClick={() => setCat(a.key)}>
                  <NavIcon name={a.icon} className="size-[17px] flex-none" aria-hidden />
                  {a.label}
                  <span className="sm-apps-count">{pagesOf(a).length}</span>
                </button>
              ))}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5">
            {searching ? (
              results.length === 0 ? (
                <p className="sm-note">No page matches “{query.trim()}”. Check the spelling, or pick an area on the left after clearing the search.</p>
              ) : (
                <ul className="sm-list sm-two">
                  {results.map((r) => (
                    <PageRow key={r.item.href} item={{ ...r.item, title: r.group ? `${r.item.title} · ${r.group}` : r.item.title }} on={activeHref === r.item.href} onNavigate={go} pin={pinFor(r.item)} />
                  ))}
                </ul>
              )
            ) : cat === "pinned" ? (
              pinned.length === 0 ? (
                <p className="sm-note">Nothing pinned yet. Press the star beside any page to keep it here and at the top of the Dashboard panel. You can pin up to {MAX_PINS}.</p>
              ) : (
                <ul className="sm-list sm-two">
                  {pinned.map((item) => (
                    <PageRow key={item.href} item={item} on={activeHref === item.href} onNavigate={go} pin={pinFor(item)} />
                  ))}
                </ul>
              )
            ) : (
              shown.map((area) => (
                <section key={area.key} className="mb-5 last:mb-0" aria-label={area.label}>
                  {blocksOf(area).map((block) => (
                    <div key={block.key} className="mb-4 last:mb-0">
                      {/* One group named like its area (Bookings, Catalog) needs no second name. */}
                      <p className="sm-apps-label">{block.title && block.title !== area.label ? (cat === "all" ? `${area.label} · ${block.title}` : block.title) : area.label}</p>
                      <ul className="sm-list sm-two">
                        {block.links.map(({ item }) => (
                          <PageRow key={item.href} item={item} on={activeHref === item.href} onNavigate={go} pin={pinFor(item)} />
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
              ))
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---- The menu --------------------------------------------------------------

export function SplitMenu({ hrOpsMenu }: { hrOpsMenu?: HrOpsMenu } = {}) {
  const pathname = usePathname();
  const { user, isLoading } = useCurrentUser();
  const { permissions } = usePermissions();
  const { isMobile, setOpenMobile, state, setOpen } = useSidebar();
  // What was clicked on THIS page: the link being opened (lit at once, before
  // the page arrives) and the area the panel shows when it is not the area of
  // the page you are on. Both belong to the page they were clicked on, so they
  // are dropped by themselves when the address changes: no effect to reset them.
  const [clicked, setClicked] = useState<{ at: string; path: string | null; area: MenuAreaKey | null }>({ at: pathname, path: null, area: null });
  const optimisticPath = clicked.at === pathname ? clicked.path : null;
  const chosen = clicked.at === pathname ? clicked.area : null;
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [appsOpen, setAppsOpen] = useState(false);

  const handleNavigate = useCallback(
    (href: string) => {
      setClicked({ at: pathname, path: href, area: null });
      if (isMobile) setOpenMobile(false);
    },
    [pathname, isMobile, setOpenMobile]
  );

  const currentPath = optimisticPath ?? pathname;

  const filtered = filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, hrOpsMenu), permissions, user?.role);
  const areas = buildMenuAreas(filtered);
  const searchAreas = buildMenuAreas(filtered, HIDE_NOTHING);
  // A page hidden from the menu still shows its area, and lights its own pin.
  const pinPlace = placeOf(searchAreas, currentPath);
  const place = placeOf(areas, currentPath) ?? pinPlace;
  const here = place?.area ?? null;
  const home = areas.find((a) => a.key === "home");
  const panelArea = areas.find((a) => a.key === (chosen ?? here ?? "home")) ?? areas[0];
  const rail = railAreas(areas, user?.role, here);
  const dashboard = home?.items.find((i) => i.href === "/dashboard");
  const myWork = home?.items.find((i) => i.href === "/my-work");

  // ---- Pins: the same store and rules as the old menu ---------------------
  const { pins, hydrated, toggle } = useWorkspacePins(user?.id);
  const pinnable = flattenPinnable(filtered);
  const allowedHrefs = new Set(pinnable.map((i) => i.href));
  const pinnedItems = hydrated ? resolvePins(pins, pinnable) : [];
  const pinnedHrefs = new Set(pinnedItems.map((i) => i.href));
  const pinFor = (item: NavItem): Pin | undefined => {
    // Only a page of the filtered menu can be pinned (the Sales team pages other than the sprint are not in it).
    if (!allowedHrefs.has(item.href)) return undefined;
    return {
      pinned: pinnedHrefs.has(item.href),
      onToggle: () => {
        const res = toggle(item.href, allowedHrefs);
        if (res.ok) return;
        // Never fail silently: the star visibly did nothing, so say why.
        if (res.reason === "limit") {
          toast.info(`You can pin up to ${MAX_PINS} pages`, { description: `Unpin one to make room for ${item.title}.` });
        } else {
          toast.error("Couldn't save your pin", { description: "This browser is blocking storage (private window?), so pins can't be remembered here." });
        }
      },
    };
  };

  const showPanel = isMobile || state === "expanded";
  const pickArea = (key: MenuAreaKey) => {
    setClicked({ at: pathname, path: optimisticPath, area: key === here ? null : key });
    if (!isMobile && state === "collapsed") setOpen(true);
  };
  const closePanel = () => (isMobile ? setOpenMobile(false) : setOpen(false));
  // On a phone the menu is a drawer: close it, so "All apps" is not stacked on top of it.
  const openApps = () => {
    if (isMobile) setOpenMobile(false);
    setAppsOpen(true);
  };
  const rowCount = panelArea ? panelArea.items.flatMap(linksOf).length + (panelArea.key === "home" ? pinnedItems.length : 0) : 0;
  const gallery = allowedHrefs.has("/gallery");
  const initials =
    user?.name
      ?.split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "VG";
  const firstName = user?.name?.split(" ")[0] || "You";

  return (
    <>
    <Sidebar collapsible="icon" variant="sidebar">
      <div className="split-menu">
        {/* ---- The strip: one tile per area ---- */}
        <nav className="sm-rail" aria-label="Areas">
          <Link href="/dashboard" onClick={() => handleNavigate("/dashboard")} className="sm-mark" aria-label="Veloria Grand, go to the dashboard">
            <Gem className="size-7" strokeWidth={1.6} aria-hidden />
          </Link>
          <div className="sm-rail-scroll">
            {!isLoading && dashboard && (
              <Link
                href={dashboard.href}
                onClick={() => handleNavigate(dashboard.href)}
                className="sm-tile"
                data-on={here === "home" && place?.href !== "/my-work"}
                data-open={panelArea?.key === "home"}
                aria-current={place?.href === "/dashboard" ? "page" : undefined}
              >
                <NavIcon name={dashboard.icon} className="size-[21px]" strokeWidth={1.8} aria-hidden />
                <span>Dashboard</span>
              </Link>
            )}
            {!isLoading && myWork && (
              <Link href={myWork.href} onClick={() => handleNavigate(myWork.href)} className="sm-tile" data-on={place?.href === "/my-work"} aria-current={place?.href === "/my-work" ? "page" : undefined}>
                <NavIcon name="ListChecks" className="size-[21px]" strokeWidth={1.8} aria-hidden />
                <span>My work</span>
              </Link>
            )}
            {!isLoading &&
              rail.map((a) => (
                <button key={a.key} type="button" className="sm-tile" data-on={here === a.key} data-open={panelArea?.key === a.key} aria-pressed={panelArea?.key === a.key} onClick={() => pickArea(a.key)}>
                  <NavIcon name={a.icon} className="size-[21px]" strokeWidth={1.8} aria-hidden />
                  <span>{a.rail}</span>
                </button>
              ))}
          </div>
          <div className="sm-rail-foot">
            <button type="button" className="sm-tile" data-gold="true" onClick={openApps} aria-haspopup="dialog">
              <LayoutGrid className="size-[21px]" strokeWidth={1.8} aria-hidden />
              <span>All apps</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="sm-tile" aria-label={`${user?.name || "Your"} account`}>
                  <Avatar size="sm">
                    <AvatarImage src={user?.image || undefined} alt="" />
                    <AvatarFallback className="bg-[rgb(253_241_209)] text-meta font-semibold text-[rgb(84_18_52)]">{initials}</AvatarFallback>
                  </Avatar>
                  <span className="max-w-full truncate px-1">{firstName}</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="end" sideOffset={10} className="w-56 rounded-xl">
                <DropdownMenuLabel>
                  <span className="block truncate font-semibold">{user?.name || "Guest"}</span>
                  <span className="block truncate text-detail font-normal text-muted-foreground">{ROLE_LABELS[user?.role || ""] || "Team member"}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild className="cursor-pointer">
                  <Link href="/me/profile" onClick={() => handleNavigate("/me/profile")}>
                    <UserRound className="size-4" aria-hidden />
                    {user?.image ? "My profile" : "Add your photo"}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem className="cursor-pointer" onSelect={() => signOutSafely("/sign-in")}>
                  <LogOut className="size-4" aria-hidden />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </nav>

        {/* ---- The panel: the chosen area's pages ---- */}
        {showPanel && (
          <div className="sm-panel">
            <Link href="/dashboard" onClick={() => handleNavigate("/dashboard")} className="sm-brand">
              <span className="sm-brand-name">Veloria Grand</span>
              <span className="sm-brand-sub">Venue management</span>
            </Link>
            {!isLoading && panelArea && (
              <>
                <div className="sm-head">
                  <p className="sm-title">{panelArea.label}</p>
                  <button type="button" className="sm-icon-btn" onClick={closePanel} aria-label={isMobile ? "Close menu" : "Hide this panel"} title={isMobile ? "Close menu" : "Hide this panel"}>
                    {isMobile ? <X className="size-[18px]" aria-hidden /> : <PanelLeftClose className="size-[18px]" aria-hidden />}
                  </button>
                </div>
                <nav className="sm-scroll" aria-label={panelArea.label}>
                  {panelArea.key === "home" && pinnedItems.length > 0 && (
                    <>
                      <p className="sm-apps-label mt-1">Pinned by you</p>
                      <ul className="sm-list mb-3">
                        {pinnedItems.map((item) => (
                          <PageRow key={`pin:${item.href}`} item={item} on={pinPlace?.href === item.href} onNavigate={handleNavigate} pin={pinFor(item)} />
                        ))}
                      </ul>
                    </>
                  )}
                  <AreaPages
                    area={panelArea}
                    activeHref={place?.href ?? null}
                    openGroups={openGroups}
                    onToggleGroup={(id, next) => setOpenGroups((g) => ({ ...g, [id]: next }))}
                    onNavigate={handleNavigate}
                    pinFor={pinFor}
                  />
                  {gallery && rowCount <= ARCH_MAX_ROWS && (
                    <Link href="/gallery" onClick={() => handleNavigate("/gallery")} className="sm-arch">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a small decorative picture; next/image adds nothing here */}
                      <img src="/dashboard/mission-palace.webp" alt="" loading="lazy" decoding="async" />
                      <span className="sm-arch-label">
                        Venue gallery
                        <ArrowUpRight className="size-3.5" aria-hidden />
                      </span>
                    </Link>
                  )}
                </nav>
                <div className="sm-foot">
                  <Link href="/get-app" onClick={() => handleNavigate("/get-app")} className="sm-row" title="Get the app on your phone">
                    <Smartphone className="sm-row-icon size-[18px]" strokeWidth={1.9} aria-hidden />
                    <span className="sm-row-text">Get the app</span>
                  </Link>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </Sidebar>
    {/* Beside the sidebar, not inside it: on a phone the sidebar is a drawer that unmounts when it closes. */}
    <AllApps open={appsOpen} onOpenChange={setAppsOpen} areas={areas} searchAreas={searchAreas} pinned={pinnedItems} activeHref={place?.href ?? null} onNavigate={handleNavigate} pinFor={pinFor} />
    </>
  );
}
