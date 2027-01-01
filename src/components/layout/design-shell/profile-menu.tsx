"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import { Bell, BookOpen, Circle, Gift, LogOut, Moon, Settings, ShieldCheck, Smartphone, Sparkles, Sun, Trophy, User } from "lucide-react";
import { signOutSafely } from "@/lib/client-auth";
import { getVelosHeaderSummary } from "@/actions/velos.actions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePermissions } from "@/hooks/use-permissions";
import { hasPermission } from "@/lib/permissions";
import { OPEN_AI_CHAT_EVENT } from "@/components/ai/ai-chat-events";
import { SoundMenuItems } from "@/components/layout/sound-settings";
import { VersionBadge } from "@/components/layout/version-badge";
import { useMyPages } from "@/components/layout/use-my-pages";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { HrOpsMenu } from "@/config/navigation";

// ============================================================
// Design shell — the "you" menu (owner's design, 1 Jan 2027)
// ============================================================
//
// One menu for the top bar's avatar and the sidebar's user card: wrap either
// button in <DesignProfileMenu> and it opens the same list. It holds everything
// the old top bar's profile menu held, plus what the design's bar has no
// button for: points, the reward store, "What's new" and "Get the app".
//
// "What's new" and the points are live parts of the top bar (design-header.tsx
// keeps them mounted, out of sight): the rows here only read what those parts
// already loaded, and ask the bar to open the "What's new" list.
//
// `short`: the sidebar's user card while today's dark wine top bar is kept
// (`design_top_bar` off). That bar has its own full profile menu, its points
// chip and its "What's new" button, so the card opens only what the old menus'
// own avatar offered: My profile, Get the app, Sign out. Nothing is listed
// twice, and no row depends on a part only the white top bar mounts.

/** Asks the top bar to open its "What's new" list (design-header.tsx listens). */
export const OPEN_WHATS_NEW_EVENT = "vg:open-whats-new";
/** The top bar announces whether "What's new" has something unread: detail = { unread: boolean }. */
export const WHATS_NEW_STATE_EVENT = "vg:whats-new-state";

const REWARDS_HREF = "/sales/sprint/rewards";
/** A row: a full finger's height on a touch screen. */
const ROW = "cursor-pointer pointer-coarse:min-h-11";

/** Whether "What's new" has something unread, as the top bar last announced it. */
export function useWhatsNewUnread(): boolean {
  const [unread, setUnread] = React.useState(false);
  React.useEffect(() => {
    const on = (e: Event) => setUnread(!!(e as CustomEvent<{ unread?: boolean }>).detail?.unread);
    window.addEventListener(WHATS_NEW_STATE_EVENT, on);
    // Ask once, in case the bar announced before this was listening.
    setUnread(document.querySelector("[data-dsh-whats-new] button > span[aria-hidden]") !== null);
    return () => window.removeEventListener(WHATS_NEW_STATE_EVENT, on);
  }, []);
  return unread;
}

export function DesignProfileMenu({
  children,
  hrOpsMenu,
  align = "end",
  side,
  sideOffset = 8,
  short = false,
  contentClassName = "",
}: {
  /** The button that opens the menu (one element: it becomes the trigger). */
  children: React.ReactElement;
  hrOpsMenu?: HrOpsMenu;
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  sideOffset?: number;
  /** Only My profile, Get the app and Sign out (see the note at the top). */
  short?: boolean;
  /** Extra class for the list itself (the sidebar's card gives it a solid surface: design-menu.css, .dsm-you-menu). */
  contentClassName?: string;
}) {
  const { user } = useCurrentUser();
  const { permissions } = usePermissions();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const mine = useMyPages(hrOpsMenu);
  const canUseAssistant = permissions.includes("ai:use");
  const whatsNewUnread = useWhatsNewUnread();
  // What opens once the menu has finished closing (see onCloseAutoFocus).
  const after = React.useRef<"assistant" | "whats-new" | null>(null);

  // The points the top bar's (hidden) points chip already loads: read, never
  // fetched from here, so the menu adds no request of its own.
  const { data: velos } = useQuery({
    queryKey: ["velos", "header", user?.id],
    queryFn: () => getVelosHeaderSummary(),
    enabled: false,
  });

  if (short) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent className={`w-60 ${contentClassName}`} align={align} side={side} sideOffset={sideOffset}>
          <DropdownMenuLabel className="font-normal">
            <div className="flex flex-col space-y-1">
              <p className="text-sm font-medium leading-none">{user?.name || "Guest"}</p>
              <p className="truncate text-xs leading-none text-muted-foreground">{user?.email || ""}</p>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link href="/me/profile" className={ROW}>
                <User className="mr-2 size-4" />
                {user?.image ? "My profile" : "Add your photo"}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/get-app" className={ROW} title="Get the app on your phone">
                <Smartphone className="mr-2 size-4" />
                Get the app
              </Link>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem className={`${ROW} text-destructive focus:text-destructive`} onClick={() => signOutSafely("/sign-in")}>
            <LogOut className="mr-2 size-4" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        className={`w-64 ${contentClassName}`}
        align={align}
        side={side}
        sideOffset={sideOffset}
        onCloseAutoFocus={(e) => {
          // The assistant is a sheet and "What's new" a popover. A menu hands
          // focus back to its button as it closes, and either of those, opened
          // before that, takes it for "focus left me" and closes again. So
          // they are opened here, once the menu has finished closing.
          const what = after.current;
          if (!what) return;
          after.current = null;
          e.preventDefault();
          window.dispatchEvent(new Event(what === "assistant" ? OPEN_AI_CHAT_EVENT : OPEN_WHATS_NEW_EVENT));
        }}
      >
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col space-y-1">
            <p className="text-sm font-medium leading-none">{user?.name || "Guest"}</p>
            <p className="truncate text-xs leading-none text-muted-foreground">{user?.email || ""}</p>
          </div>
        </DropdownMenuLabel>

        {/* Points and rewards: the old bar's points chip, as rows. */}
        {(velos || mine.has(REWARDS_HREF)) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {velos && (
                <DropdownMenuItem asChild>
                  <Link
                    href="/performance/velos"
                    className={ROW}
                    aria-label={`My points: ${velos.points} this month${velos.rank ? `, rank ${velos.rank} of ${velos.players}` : ""}`}
                    // What the old chip said when pointed at: the gap to chase, or the lead to keep.
                    title={
                      velos.ptsToNextRank != null && velos.rank != null
                        ? `Only ${velos.ptsToNextRank} pts to overtake #${velos.rank - 1}`
                        : velos.leadOverNext != null
                          ? `You lead #2 by ${velos.leadOverNext} pts`
                          : `${velos.points} pts this month${velos.rank ? `, #${velos.rank} of ${velos.players}` : ""}`
                    }
                  >
                    <Trophy className="mr-2 size-4" />
                    <span>My points</span>
                    <span className="ml-auto text-xs font-semibold tabular-nums text-foreground">
                      {velos.points.toLocaleString("en-IN")} pts{velos.rank ? ` · #${velos.rank}` : ""}
                    </span>
                  </Link>
                </DropdownMenuItem>
              )}
              {mine.has(REWARDS_HREF) && (
                <DropdownMenuItem asChild>
                  <Link href={REWARDS_HREF} className={ROW}>
                    <Gift className="mr-2 size-4" />
                    Reward store
                  </Link>
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link href="/me/profile" className={ROW}>
              <User className="mr-2 size-4" />
              {user?.image ? "My profile" : "Add your photo"}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/notifications" className={ROW}>
              <Bell className="mr-2 size-4" />
              Notifications
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/settings" className={ROW}>
              <Settings className="mr-2 size-4" />
              Settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/me/security" className={ROW}>
              <ShieldCheck className="mr-2 size-4" />
              Security &amp; 2FA
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        {/* Click sounds: on for everyone by default, switched off or turned
            down here (per browser). */}
        <DropdownMenuSeparator />
        <SoundMenuItems />

        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {/* The assistant has its own button in the bar from a small laptop
              up; below that this is its way in. Same gate as the panel:
              ai-chat-wrapper.tsx. */}
          {canUseAssistant && (
            <DropdownMenuItem className={`${ROW} lg:hidden`} onSelect={() => (after.current = "assistant")}>
              <Sparkles className="mr-2 size-4" />
              Veloria AI Assistant
            </DropdownMenuItem>
          )}
          {/* Sales roles have no Settings menu: this is their way to go
              Online / Away. */}
          {user?.role && hasPermission(user.role, "leads:read") && (
            <DropdownMenuItem asChild>
              <Link href="/settings/rep-availability" className={ROW}>
                <Circle className="mr-2 size-4" />
                Set availability (Online / Away)
              </Link>
            </DropdownMenuItem>
          )}
          {mounted && (
            <DropdownMenuItem
              className={ROW}
              onSelect={(e) => {
                // Keep the menu open so the theme flip is visible in place.
                e.preventDefault();
                setTheme(resolvedTheme === "dark" ? "light" : "dark");
              }}
            >
              {resolvedTheme === "dark" ? <Sun className="mr-2 size-4" /> : <Moon className="mr-2 size-4" />}
              {resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link href="/playbook" className={ROW}>
              <BookOpen className="mr-2 size-4" />
              Guided Playbook
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem className={ROW} onSelect={() => (after.current = "whats-new")}>
            <Gift className="mr-2 size-4" />
            <span>What&apos;s new</span>
            {whatsNewUnread && <span className="ml-auto rounded-full bg-primary/12 px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-primary">New</span>}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/get-app" className={ROW} title="Get the app on your phone">
              <Smartphone className="mr-2 size-4" />
              Get the app
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        <DropdownMenuItem className={`${ROW} text-destructive focus:text-destructive`} onClick={() => signOutSafely("/sign-in")}>
          <LogOut className="mr-2 size-4" />
          Sign out
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {/* Version footer: build-time app version, muted. */}
        <div className="flex items-center justify-center px-2 py-1.5">
          <VersionBadge />
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
