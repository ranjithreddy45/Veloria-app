"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, ChevronRight, LayoutGrid, Menu, PanelLeftClose, PanelLeftOpen, Plus, Search, Sparkles } from "lucide-react";
import { NotificationPopover } from "@/components/layout/notification-popover";
import { ActiveAlertsPopup } from "@/components/layout/active-alerts-popup";
import { CommandPalette } from "@/components/layout/command-palette";
import { VelosChip } from "@/components/layout/velos-chip";
import { WhatsNew } from "@/components/layout/whats-new";
import { BackButton } from "@/components/layout/back-button";
import { CREATE_ACTIONS } from "@/components/layout/create-actions";
import { AvailabilityToggle } from "@/components/availability/availability-toggle";
import { OPEN_AI_CHAT_EVENT } from "@/components/ai/ai-chat-events";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePermissions } from "@/hooks/use-permissions";
import { useSidebar } from "@/components/ui/sidebar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { applyHrOpsMenu, filterNavigationByPermissions, sidebarNavigation, type HrOpsMenu } from "@/config/navigation";
import { buildMenuAreas } from "@/config/menu-areas";
import { HIDE_NOTHING } from "@/config/nav-more-tools";
import { buildTrail } from "./breadcrumb";
import { DesignProfileMenu, OPEN_WHATS_NEW_EVENT, WHATS_NEW_STATE_EVENT, useWhatsNewUnread } from "./profile-menu";
import "./shell-tokens.css";
import "./design-header.css";

// ============================================================
// Design shell — the top bar (owner's design of the whole staff app, 1 Jan 2027)
// ============================================================
//
// Shown instead of AppHeader when the `design_shell` switch is on; same props.
// The design: sidebar toggle, "Area > Page", a search field with its keyboard
// hint, a "Workflow" link, a bell and the avatar, on a white bar; on a phone a
// plum bar with menu, the page's name, search, all apps and the bell.
//
// The real bar does more than the design draws, and none of it is dropped.
// Where each thing lives now:
//   - Back arrow                 beside the toggle (only off the menu's pages)
//   - Page switcher ("Go to")    the trail: the area opens "All apps" there,
//                                each page above is a link
//   - Create                     a quiet button left of the search field
//                                (a phone has it in the bottom bar)
//   - Approvals chip             the sidebar's "Approvals" row, with its count
//   - Search, Cmd/Ctrl+K         the search field (an icon when there is no room)
//   - Ask Veloria, alerts, bell  quiet icon buttons before the avatar
//   - Points, rewards, What's new, sounds, theme, availability, Get the app,
//     version, sign out          the avatar's menu (profile-menu.tsx)
//   - Lead-routing status        a dot on the avatar's corner
//
// The bell, alerts, search window, points, "What's new", status and back arrow
// are today's own components, mounted here unchanged.

/** The menu builder's "All apps" dialog listens for this. `detail.area` asks for an area to open on. */
export const OPEN_ALL_APPS_EVENT = "vg:open-all-apps";

function openAllApps(area?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_ALL_APPS_EVENT, { detail: area ? { area } : undefined }));
}

function initials(name: string | null | undefined): string {
  return (
    name
      ?.split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "VG"
  );
}

export function DesignHeader({ hrOpsMenu }: { hrOpsMenu?: HrOpsMenu } = {}) {
  const pathname = usePathname();
  const { user } = useCurrentUser();
  const { permissions } = usePermissions();
  const { isMobile, state, openMobile, toggleSidebar } = useSidebar();
  const [commandOpen, setCommandOpen] = React.useState(false);
  const role = user?.role;
  const canUseAssistant = permissions.includes("ai:use");

  // The keyboard hint: the Command key on a Mac, Ctrl everywhere else. Set
  // after the page loads, so the server and the browser draw the same thing first.
  const [shortcut, setShortcut] = React.useState("⌘ K");
  React.useEffect(() => {
    if (!/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) setShortcut("Ctrl K");
  }, []);

  // Where we are. The person's own menu names the page and says which crumbs
  // are links; the whole menu only names a page they reached by a link.
  const trail = React.useMemo(() => {
    const all = applyHrOpsMenu(sidebarNavigation, hrOpsMenu);
    const mine = buildMenuAreas(filterNavigationByPermissions(all, permissions, role), HIDE_NOTHING);
    return buildTrail(pathname, mine, buildMenuAreas(all, HIDE_NOTHING));
    // `permissions` is a new array each render; the role is what it is made from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, hrOpsMenu, role]);

  // "What's new" lives in the avatar's menu, but its list is today's own
  // component: it stays mounted out of sight, opens when the menu asks, and
  // its unread mark is passed on to the avatar and the menu's row.
  const whatsNewRef = React.useRef<HTMLSpanElement>(null);
  const avatarRef = React.useRef<HTMLButtonElement>(null);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const whatsNewUnread = useWhatsNewUnread();
  React.useEffect(() => {
    const host = whatsNewRef.current;
    if (!host) return;
    const button = () => host.querySelector<HTMLButtonElement>("button");
    const announce = () => {
      // Out of the Tab order: it is opened from the menu, never by itself.
      // (Set again whenever the part redraws, in case its button is a new one.)
      const b = button();
      if (b && b.getAttribute("tabindex") !== "-1") b.setAttribute("tabindex", "-1");
      window.dispatchEvent(new CustomEvent(WHATS_NEW_STATE_EVENT, { detail: { unread: host.querySelector("button > span[aria-hidden]") !== null } }));
    };
    announce();
    const seen = new MutationObserver(announce);
    seen.observe(host, { childList: true, subtree: true });
    const open = () => button()?.click();
    window.addEventListener(OPEN_WHATS_NEW_EVENT, open);
    return () => {
      seen.disconnect();
      window.removeEventListener(OPEN_WHATS_NEW_EVENT, open);
    };
  }, []);

  // The bell is today's component and has no name of its own for a screen reader.
  const bellRef = React.useRef<HTMLSpanElement>(null);
  // It is named here, and again if the part ever draws a new button.
  React.useEffect(() => {
    const host = bellRef.current;
    if (!host) return;
    const name = () => {
      const bell = host.querySelector(":scope > button");
      if (bell && !bell.getAttribute("aria-label")) {
        bell.setAttribute("aria-label", "Notifications");
        bell.setAttribute("title", "Notifications");
      }
    };
    name();
    const seen = new MutationObserver(name);
    seen.observe(host, { childList: true });
    return () => seen.disconnect();
  }, []);

  const menuOpen = isMobile ? openMobile : state === "expanded";
  // The nearest page above this one shows first when room is short.
  const lastParent = trail.parents.length - 1;

  return (
    <header data-slot="app-header" data-shell="design" className="dsh-bar">
      {/* The sidebar toggle; on a phone, the menu button that opens the drawer. */}
      <button
        ref={toggleRef}
        type="button"
        className="dsh-ic dsh-toggle"
        data-sidebar="trigger"
        data-slot="sidebar-trigger"
        onClick={toggleSidebar}
        aria-label={menuOpen ? "Close menu" : "Open menu"}
        aria-expanded={menuOpen}
        title={menuOpen ? "Close menu" : "Open menu"}
      >
        {state === "expanded" ? <PanelLeftClose className="dsh-toggle-desk" aria-hidden /> : <PanelLeftOpen className="dsh-toggle-desk" aria-hidden />}
        <Menu className="dsh-toggle-phone" aria-hidden />
      </button>

      {/* Back: the app has no browser bar on a phone (the mobile app, a
          home-screen shortcut), so this is the only way back out of a lead,
          booking, etc. Hidden on the menu's own pages. See lib/nav/back-target. */}
      <BackButton />

      {/* "Area > Page". The area opens "All apps" on that area. */}
      <nav className="dsh-trail" aria-label="You are here">
        <ol>
          {trail.area && (
            <li className="dsh-step-area">
              {trail.area.mine ? (
                <button type="button" className="dsh-crumb tap-exempt" onClick={() => openAllApps(trail.area!.key)} title={`All pages in ${trail.area.label}`}>
                  {trail.area.label}
                </button>
              ) : (
                <span className="dsh-crumb">{trail.area.label}</span>
              )}
              <ChevronRight aria-hidden />
            </li>
          )}
          {trail.parents.map((p, i) => (
            <li key={`${p.label}:${i}`} className={i === lastParent ? "dsh-step-parent dsh-step-nearest" : "dsh-step-parent"}>
              {p.href ? (
                <Link href={p.href} className="dsh-crumb tap-exempt">
                  {p.label}
                </Link>
              ) : (
                <span className="dsh-crumb">{p.label}</span>
              )}
              <ChevronRight aria-hidden />
            </li>
          ))}
          <li className="dsh-here" aria-current="page">
            <strong className="dsh-title">{trail.title}</strong>
          </li>
        </ol>
      </nav>

      <div className="dsh-tools">
        {/* Create: the same list as before. On a phone it is the centre button
            of the bottom bar. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="dsh-create" title="Create new" aria-label="Create new">
              <Plus aria-hidden />
              <span>Create</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-52" align="end" sideOffset={8}>
            <DropdownMenuLabel>Create new</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {CREATE_ACTIONS.map((a) => (
                <DropdownMenuItem key={a.href} asChild>
                  <Link href={a.href} className="cursor-pointer">
                    <a.icon className="mr-2 size-4" /> {a.label}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Search: a field while the bar has room, an icon when it has not.
            Both open the same search window, as Cmd/Ctrl+K does. "Workflow"
            (the step-by-step guides) sits beside the field and steps out
            first when the bar is full: design-header.css, .dsh-find. */}
        <div className="dsh-find">
          <button type="button" className="dsh-search" onClick={() => setCommandOpen(true)} aria-label="Search workspace" aria-keyshortcuts="Meta+K Control+K">
            <Search aria-hidden />
            <span>Search workspace</span>
            <kbd aria-hidden>{shortcut}</kbd>
          </button>
          <Link href="/playbook" className="dsh-flow tap-exempt" title="Step-by-step guides">
            <ArrowRight aria-hidden />
            <span>Workflow</span>
          </Link>
        </div>
        <button type="button" className="dsh-ic dsh-search-ic" onClick={() => setCommandOpen(true)} aria-label="Search workspace" title="Search">
          <Search aria-hidden />
        </button>
        <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />

        {/* All apps, on a phone (the sidebar has its own button). */}
        <button type="button" className="dsh-ic dsh-apps" onClick={() => openAllApps()} aria-label="Browse all apps" title="All apps">
          <LayoutGrid aria-hidden />
        </button>

        <div className="dsh-cluster">
          {/* The assistant, from a small laptop up; below that it opens from
              the "you" menu. Same gate as the panel: ai-chat-wrapper.tsx. */}
          {canUseAssistant && (
            <button type="button" className="dsh-assistant" onClick={() => window.dispatchEvent(new Event(OPEN_AI_CHAT_EVENT))} aria-label="Open Veloria AI Assistant" title="Ask Veloria">
              <Sparkles aria-hidden />
            </button>
          )}
          {/* Must-act items for THIS person. Draws nothing when the list is empty. */}
          <ActiveAlertsPopup />
          {/* Notifications: the design's bell, with its unread dot. */}
          <span ref={bellRef} className="dsh-bell">
            <NotificationPopover />
          </span>
        </div>

        {/* You. */}
        <div className="dsh-user">
          <DesignProfileMenu hrOpsMenu={hrOpsMenu}>
            <button ref={avatarRef} type="button" className="dsh-avatar tap-exempt" aria-label="Your profile and settings" title="Profile options">
              <Avatar>
                <AvatarImage src={user?.image || undefined} alt={user?.name || ""} />
                <AvatarFallback>{initials(user?.name)}</AvatarFallback>
              </Avatar>
              {whatsNewUnread && <span className="dsh-avatar-new" aria-hidden />}
            </button>
          </DesignProfileMenu>
          {/* One instance only: it also keeps "last seen" fresh for lead
              routing (it stays mounted when hidden). */}
          <div className="dsh-presence">
            <AvailabilityToggle variant="line" />
          </div>
        </div>
      </div>

      {/* Mounted, out of sight. The points chip is what celebrates new points;
          its numbers show in the "you" menu. */}
      <div hidden>
        <VelosChip />
      </div>
      <span
        ref={whatsNewRef}
        className="dsh-whats-new"
        data-dsh-whats-new=""
        aria-hidden
        // When the list closes, focus comes back to its (unseen) button: hand
        // it on to something the person can see. Only for the button itself:
        // focus inside the open list also arrives here (React passes events up
        // through a portal), and moving that would close the list at once.
        onFocus={(e) => {
          if (e.currentTarget.contains(e.target as Node)) (avatarRef.current?.offsetParent ? avatarRef.current : toggleRef.current)?.focus();
        }}
      >
        <WhatsNew />
      </span>
    </header>
  );
}
