"use client";

// ============================================================
// Design shell — the plum sidebar (owner's design, 1 Jan 2027)
// ============================================================
//
// ONE sidebar: the logo, an "All apps" button, the sections WORKSPACE /
// PINNED / SALES & BOOKINGS / MANAGE, then Playbook, Settings and the person's
// card. Shown in place of SplitMenu / AppSidebar while the `design_shell`
// switch is on.
//
// It draws from the SAME filtered menu today's menus draw (switches,
// permissions, venue scope), picked by ./menu-model.ts, so it can never offer
// a page the old menu would not. Every other page is in "All apps"
// (./all-apps-dialog.tsx). Pins are the same store as the old menus'.
//
// It sits inside the shared <Sidebar>, so the top bar's menu button, the
// Ctrl/Cmd+B shortcut and the phone drawer all work unchanged: "closed" folds
// it to a strip of icons, and on a phone it is a drawer.
//
// Anyone may open "All apps" with
//   window.dispatchEvent(new CustomEvent("vg:open-all-apps"))

import { createElement, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  BriefcaseBusiness,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  ContactRound,
  FileCheckCorner,
  Kanban,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  ScrollText,
  Settings,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import "./shell-tokens.css";
import "./design-menu.css";
import { getMyPendingApprovalsCount } from "@/actions/pending-approvals.actions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePermissions } from "@/hooks/use-permissions";
import { sidebarNavigation, filterNavigationByPermissions, applyHrOpsMenu, type HrOpsMenu, type NavItem } from "@/config/navigation";
import { buildMenuAreas, placeOf } from "@/config/menu-areas";
import { HIDE_NOTHING } from "@/config/nav-more-tools";
import { MAX_PINS, flattenPinnable, resolvePins } from "@/lib/workspace/pins";
import { useWorkspacePins } from "@/lib/workspace/use-workspace-pins";
import { Sidebar, useSidebar } from "@/components/ui/sidebar";
import { NavIcon, ROLE_LABELS } from "@/components/layout/app-sidebar";
import { AllAppsDialog, type AppsView, type PinControl } from "./all-apps-dialog";
import { DesignProfileMenu } from "./profile-menu";
import { activeRowKey, approvalsHref, buildShellMenu, type ShellRow } from "./menu-model";

/** Nothing to listen to: `useSyncExternalStore` is used only to tell the server's drawing from the browser's. */
const noSubscription = () => () => {};

/** The person's role in words. Roles today's list does not name are spelled out from their key. */
function roleName(role: string | undefined): string {
  if (!role) return "Team member";
  if (ROLE_LABELS[role]) return ROLE_LABELS[role];
  const words = role.toLowerCase().split("_").filter(Boolean);
  if (!words.length) return "Team member";
  return words.map((w, i) => (w === "hr" || w === "bd" ? w.toUpperCase() : i === 0 ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
}

/**
 * Opens "All apps" from anywhere (the top bar's grid button on phones, and its
 * breadcrumb, use it). `detail.area` (an area's key) opens it on that area.
 */
export const OPEN_ALL_APPS_EVENT = "vg:open-all-apps";

/** The design's own icons for its fixed rows; any other page keeps the menu's icon. */
const DESIGN_ICONS: Record<string, LucideIcon> = {
  LayoutDashboard,
  BriefcaseBusiness,
  ListChecks,
  FileCheckCorner,
  ContactRound,
  Kanban,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ScrollText,
  Landmark,
  UsersRound,
  ChartNoAxesCombined,
  BookOpen,
  Settings,
};

/** Fixed rows carry one of the design's icon names; pinned and filled-in pages carry the menu's own. */
function RowIcon({ row }: { row: ShellRow }) {
  const fixed = !row.key.startsWith("pin:") && !row.key.startsWith("fill:");
  const Design = fixed ? DESIGN_ICONS[row.icon] : undefined;
  // createElement, not <Design/>: a component picked at render time reads to the
  // React compiler lint as "created during render". The map holds stable ones.
  return Design ? createElement(Design, { strokeWidth: 2, "aria-hidden": true }) : <NavIcon name={row.icon} strokeWidth={2} aria-hidden />;
}

/** The lotus mark, as drawn in the design. */
function LotusMark() {
  return (
    <svg width="42" height="40" viewBox="0 0 48 44" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true">
      <path d="M24 39C15 31 14 17 24 4c10 13 9 27 0 35Zm0 0C13 36 6 27 7 10c11 4 17 15 17 29Zm0 0c11-3 18-12 17-29-11 4-17 15-17 29Z" />
      <path d="M24 39C13 41 4 33 1.5 19c11 1 19 9 22.5 20Zm0 0c11 2 20-6 22.5-20-11 1-19 9-22.5 20Z" />
    </svg>
  );
}

/** The person's photo, or their initials when there is none or it does not load. */
function Face({ src, initials }: { src: string | null | undefined; initials: string }) {
  // Remembered per address, so a new photo gets its own try.
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="dsm-face">
      {/* eslint-disable-next-line @next/next/no-img-element -- a 36px avatar; next/image adds nothing here */}
      {src && failed !== src ? <img src={src} alt="" onError={() => setFailed(src)} /> : initials}
    </span>
  );
}

function Row({ row, on, mini, onNavigate }: { row: ShellRow; on: boolean; mini: boolean; onNavigate: (href: string) => void }) {
  const badge = row.badge && row.badge > 0 ? row.badge : 0;
  return (
    <li>
      <Link
        href={row.href}
        onClick={() => onNavigate(row.href)}
        className="dsm-row tap-exempt"
        data-on={on}
        data-badge={badge > 0}
        aria-current={on ? "page" : undefined}
        aria-label={badge > 0 ? `${row.title}, ${badge} waiting` : mini ? row.title : undefined}
        // Folded, the name is only here. Open, a pinned or filled-in page can have a name too long for the row.
        title={mini ? (badge > 0 ? `${row.title} (${badge})` : row.title) : row.key.startsWith("pin:") || row.key.startsWith("fill:") ? row.title : undefined}
      >
        <RowIcon row={row} />
        <span className="dsm-row-text">{row.title}</span>
        {badge > 0 && <span className="dsm-badge">{badge > 99 ? "99+" : badge}</span>}
      </Link>
    </li>
  );
}

export function DesignMenu({
  hrOpsMenu,
  liveTopBar = false,
}: {
  hrOpsMenu?: HrOpsMenu;
  /**
   * Today's dark wine top bar is kept beside this menu (`design_top_bar` off).
   * That bar has its own full profile menu, so the person's card here opens the
   * short one (My profile, Get the app, Sign out): see profile-menu.tsx.
   */
  liveTopBar?: boolean;
} = {}) {
  const pathname = usePathname();
  const { user, isLoading } = useCurrentUser();
  const { permissions, hasPermission } = usePermissions();
  const { isMobile, setOpenMobile, state } = useSidebar();
  // The link just clicked on THIS page is lit at once, before the page
  // arrives. It belongs to the page it was clicked on, so it is dropped by
  // itself when the address changes: no effect to reset it.
  const [clicked, setClicked] = useState<{ at: string; path: string | null }>({ at: pathname, path: null });
  // Forgotten for good once the address has moved on (set while rendering, the
  // way React asks for state that follows a prop). Otherwise the browser's Back
  // button, returning to the page the click was made on, lit the row of the
  // page just left: on Leads, "Finance" stayed lit after Back from Invoices.
  if (clicked.path && clicked.at !== pathname) setClicked({ at: pathname, path: null });
  const currentPath = clicked.at === pathname && clicked.path ? clicked.path : pathname;
  // Back or Forward pressed before the clicked page arrived: that page is not
  // coming, so its row must not stay lit on the page the person is still on.
  useEffect(() => {
    const forget = () => setClicked((c) => (c.path ? { at: c.at, path: null } : c));
    window.addEventListener("popstate", forget);
    return () => window.removeEventListener("popstate", forget);
  }, []);
  // True once the page is awake in the browser (see the person's card below).
  const awake = useSyncExternalStore(noSubscription, () => true, () => false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [appsView, setAppsView] = useState<AppsView>("all");

  const handleNavigate = useCallback(
    (href: string) => {
      setClicked({ at: pathname, path: href });
      if (isMobile) setOpenMobile(false);
    },
    [pathname, isMobile, setOpenMobile]
  );

  // The drawer does not know the router moved (a link in the person's menu, the
  // browser's back button): close it whenever the address changes.
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);

  // What had focus when "All apps" was opened, to hand focus back on close.
  const appsOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const area = (e as CustomEvent<{ area?: string } | undefined>).detail?.area;
      const active = document.activeElement;
      appsOpener.current = active instanceof HTMLElement && active !== document.body ? active : null;
      // The phone drawer closes first: two layers over the page is one too many.
      setOpenMobile(false);
      // An unknown key shows everything (the dialog checks it against the person's areas).
      setAppsView(typeof area === "string" && area ? (area as AppsView) : "all");
      setAppsOpen(true);
    };
    window.addEventListener(OPEN_ALL_APPS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ALL_APPS_EVENT, onOpen);
  }, [setOpenMobile]);
  // The sidebar's own button goes through the same event as every other opener.
  const openApps = () => window.dispatchEvent(new CustomEvent(OPEN_ALL_APPS_EVENT));

  // ---- The same filtered menu today's menus draw ---------------------------
  const filtered = filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, hrOpsMenu), permissions, user?.role);
  const areas = buildMenuAreas(filtered);
  const allAreas = buildMenuAreas(filtered, HIDE_NOTHING);

  // ---- Pins: the same store and rules as the old menus ---------------------
  const { pins, hydrated, toggle } = useWorkspacePins(user?.id);
  const pinnable = flattenPinnable(filtered);
  const allowedHrefs = new Set(pinnable.map((i) => i.href));
  const pinnedItems = hydrated ? resolvePins(pins, pinnable) : [];
  const pinnedHrefs = new Set(pinnedItems.map((i) => i.href));
  const pinFor = (item: NavItem): PinControl | undefined => {
    // Only a page of the filtered menu can be pinned (the Sales team pages other than the sprint are not in it).
    if (!allowedHrefs.has(item.href)) return undefined;
    return {
      pinned: pinnedHrefs.has(item.href),
      onToggle: () => {
        const res = toggle(item.href, allowedHrefs);
        if (res.ok) return;
        // Never fail silently: the pin visibly did nothing, so say why.
        if (res.reason === "limit") {
          toast.info(`You can pin up to ${MAX_PINS} pages`, { description: `Unpin one to make room for ${item.title}.` });
        } else {
          toast.error("Couldn't save your pin", { description: "This browser is blocking storage (private window?), so pins can't be remembered here." });
        }
      },
    };
  };

  // ---- Approvals: today's top-bar chip, as the row's count ------------------
  // The same query key, timing and target as pending-approvals-chip.tsx, so the
  // number is the one the chip shows.
  const { data: waiting } = useQuery({
    queryKey: ["pending-approvals", user?.id],
    queryFn: () => getMyPendingApprovalsCount(),
    enabled: !!user?.id,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 45_000,
  });
  const approvals = waiting && waiting.total > 0 ? { total: waiting.total, href: approvalsHref(waiting.breakdown, hasPermission("hr:read")) } : null;

  const menu = buildShellMenu({ filtered, areas, allAreas, role: user?.role, pinned: pinnedItems, approvals });
  const activeKey = activeRowKey(menu, currentPath, allAreas);
  const placeHref = placeOf(allAreas, currentPath)?.href ?? null;

  // With pins or filled-in sections the list can be longer than the screen:
  // keep the lit row in sight when the page (or the list) changes.
  const navRef = useRef<HTMLElement | null>(null);
  const rowCount = menu.sections.reduce((n, s) => n + s.rows.length, 0);
  useEffect(() => {
    const nav = navRef.current;
    const lit = nav?.querySelector<HTMLElement>('.dsm-row[data-on="true"]');
    if (!nav || !lit) return;
    const box = nav.getBoundingClientRect();
    const row = lit.getBoundingClientRect();
    // 16px: clear of the fade at the list's foot.
    if (row.top < box.top) nav.scrollTop -= box.top - row.top + 8;
    else if (row.bottom > box.bottom - 16) nav.scrollTop += row.bottom - box.bottom + 24;
  }, [activeKey, rowCount, isLoading]);

  const mini = !isMobile && state === "collapsed";
  const initials =
    user?.name
      ?.split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "VG";

  // The person's card. `key`: the same button before and after the menu is wrapped round it.
  const meCard = (
    <button key="me" type="button" className="dsm-me tap-exempt" aria-label={`${user?.name || "Your"} account`} title={mini ? user?.name || "Your account" : undefined}>
      <Face src={user?.image} initials={initials} />
      <span className="dsm-me-text">
        <b>{user?.name || "You"}</b>
        <small>{roleName(user?.role)}</small>
      </span>
      <ChevronDown aria-hidden />
    </button>
  );

  return (
    <>
      <Sidebar collapsible="icon" variant="sidebar">
        <div className="design-menu" data-mini={mini} data-drawer={isMobile} data-bar={liveTopBar ? "live" : "design"}>
          <div className="dsm-top">
            <Link href="/dashboard" onClick={() => handleNavigate("/dashboard")} className="dsm-brand tap-exempt" aria-label="Veloria Grand, go to the dashboard" title={mini ? "Veloria Grand" : undefined}>
              <LotusMark />
              <span>Veloria Grand</span>
            </Link>
            {isMobile && (
              <button type="button" className="dsm-close tap-exempt" onClick={() => setOpenMobile(false)} aria-label="Close menu">
                <X className="size-[18px]" aria-hidden />
              </button>
            )}
          </div>

          {/* Above the list, not in it: with pins or filled-in sections the list
              scrolls, and the way to every other page must not scroll away. */}
          <button type="button" className="dsm-row dsm-apps tap-exempt" onClick={openApps} aria-haspopup="dialog" aria-expanded={appsOpen} aria-label={mini ? "All apps" : undefined} title={mini ? "All apps" : undefined}>
            <LayoutGrid strokeWidth={2} aria-hidden />
            <span className="dsm-row-text">All apps</span>
            <ChevronRight strokeWidth={2} aria-hidden />
          </button>
          <nav className="dsm-nav" aria-label="Main menu" ref={navRef}>
            {!isLoading &&
              menu.sections.map((section) => (
                <div key={section.key} className="dsm-section" role="group" aria-label={section.label}>
                  <p className="dsm-label" aria-hidden>
                    {section.label}
                  </p>
                  <ul className="dsm-list">
                    {section.rows.map((row) => (
                      <Row key={row.key} row={row} on={activeKey === row.key} mini={mini} onNavigate={handleNavigate} />
                    ))}
                  </ul>
                </div>
              ))}
          </nav>

          <div className="dsm-base">
            {!isLoading && menu.base.length > 0 && (
              <ul className="dsm-list">
                {menu.base.map((row) => (
                  <Row key={row.key} row={row} on={activeKey === row.key} mini={mini} onNavigate={handleNavigate} />
                ))}
              </ul>
            )}
            {/* With the white top bar: the same "you" menu as its avatar (profile, points, sound, What's new, Get the app, sign out).
                Beside today's wine top bar, which has its own: the short one. */}
            {/* The menu is wrapped round the card only once the page is awake: the
                server then sends a plain button, with no generated id on it for
                the browser to disagree with (a hydration warning seen on a few
                loads in a hundred named this button's id). */}
            {awake ? (
              <DesignProfileMenu hrOpsMenu={hrOpsMenu} short={liveTopBar} contentClassName="dsm-you-menu" side={isMobile ? "top" : "right"} align={isMobile ? "start" : "end"} sideOffset={isMobile ? 8 : 18}>
                {meCard}
              </DesignProfileMenu>
            ) : (
              meCard
            )}
          </div>
        </div>
      </Sidebar>
      {/* Beside the sidebar, not inside it: on a phone the sidebar is a drawer that unmounts when it closes. */}
      <AllAppsDialog open={appsOpen} onOpenChange={setAppsOpen} view={appsView} onViewChange={setAppsView} areas={areas} searchAreas={allAreas} pinned={pinnedItems} activeHref={placeHref} onNavigate={handleNavigate} pinFor={pinFor} opener={() => appsOpener.current} />
    </>
  );
}
