"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { signOutSafely } from "@/lib/client-auth";
import {
  Search,
  Bell,
  User,
  Settings,
  LogOut,
  Sun,
  Moon,
  BookOpen,
  Sparkles,
  Plus,
  ShieldCheck,
  Circle,
  ChevronDown,
} from "lucide-react";
import { useTheme } from "next-themes";
import { NotificationPopover } from "@/components/layout/notification-popover";
import { ActiveAlertsPopup } from "@/components/layout/active-alerts-popup";
import { CommandPalette } from "@/components/layout/command-palette";
import { VelosChip } from "@/components/layout/velos-chip";
import { PendingApprovalsChip } from "@/components/layout/pending-approvals-chip";
import { WhatsNew } from "@/components/layout/whats-new";
import { VersionBadge } from "@/components/layout/version-badge";
import { AvailabilityToggle } from "@/components/availability/availability-toggle";
import { useCurrentUser } from "@/hooks/use-current-user";
import { cn } from "@/lib/utils";
import { hasPermission } from "@/lib/permissions";
import { usePermissions } from "@/hooks/use-permissions";
import { OPEN_AI_CHAT_EVENT } from "@/components/ai/ai-chat-events";
import { CREATE_ACTIONS } from "@/components/layout/create-actions";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { BackButton } from "@/components/layout/back-button";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SoundMenuItems } from "@/components/layout/sound-settings";
import { PageSwitcher } from "@/components/layout/page-switcher";
import { isStaffRole } from "@/lib/roles";
import type { HrOpsMenu } from "@/config/navigation";
import "./app-header.css";

// ============================================================
// Breadcrumb helpers
// ============================================================

const ROUTE_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  kra: "KRA", // /me/kra and /performance/kra read "Kra" otherwise
  // The module is called "Enquiry" everywhere a user can see it — the sidebar
  // item, the page heading, the page <title>. The breadcrumb saying "Contacts"
  // was the only place still using the old internal name, so the same screen
  // appeared to have two different names depending on where you looked.
  contacts: "Enquiry",
  leads: "Leads",
  pipeline: "Sales Pipeline",
  bookings: "Bookings",
  calendar: "Calendar",
  tasks: "Tasks",
  invoices: "Invoices",
  payments: "Payments",
  notifications: "Notifications",
  reports: "Reports",
  settings: "Settings",
  users: "Users",
  "activity-log": "Activity Log",
  portal: "Portal",
  // BD / acquisition + engagement + module sections (no raw "Bd"/"Crm" slugs — T-202).
  bd: "BD CRM",
  crm: "Engagement",
  owners: "Hall Owners",
  deals: "Deals",
  properties: "Properties",
  followups: "Follow-ups",
  projects: "Projects",
  quotations: "Quotations",
  contracts: "Contracts",
  approvals: "Approvals",
  inquiries: "Web Inquiries",
  availability: "Slot Availability",
  commissions: "Commissions",
  payouts: "Payouts",
  referrals: "Referrals",
  performance: "Performance",
  loyalty: "Loyalty",
  reviews: "Reviews",
  surveys: "Surveys",
  vendors: "Vendors",
  analytics: "Analytics",
  signals: "Sales Signals",
  calls: "Call Log",
  cadences: "Cadences",
  "email-tracking": "Email Insights",
  whatsapp: "WhatsApp",
};

// Singular labels for a record-id segment, derived from its parent collection, so a
// breadcrumb shows "Lead" / "Deal" instead of a raw CUID (BD BUG-010 / Sales SCRM-008).
const RECORD_SINGULAR: Record<string, string> = {
  leads: "Lead", deals: "Deal", owners: "Owner", contacts: "Contact",
  quotations: "Quotation", contracts: "Contract", properties: "Property",
  inquiries: "Inquiry", bookings: "Booking", invoices: "Invoice",
  projects: "Project", quotes: "Quote", vendors: "Vendor", tasks: "Task",
};
// A database id segment: long alphanumeric containing a digit (CUIDs, etc.).
function isRecordIdSegment(s: string) {
  return /^[a-z0-9]{16,}$/i.test(s) && /\d/.test(s);
}

function generateBreadcrumbs(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  return segments.map((segment, index) => {
    let label: string;
    if (ROUTE_LABELS[segment]) {
      label = ROUTE_LABELS[segment];
    } else if (isRecordIdSegment(segment)) {
      const parent = segments[index - 1];
      label = (parent && RECORD_SINGULAR[parent]) || "Details";
    } else {
      label = segment.charAt(0).toUpperCase() + segment.slice(1);
    }
    return {
      label,
      href: "/" + segments.slice(0, index + 1).join("/"),
      isLast: index === segments.length - 1,
    };
  });
}

// ============================================================
// AppHeader Component
// ============================================================

export function AppHeader({ hrOpsMenu }: { hrOpsMenu?: HrOpsMenu } = {}) {
  const pathname = usePathname();
  const { user } = useCurrentUser();
  const breadcrumbs = generateBreadcrumbs(pathname);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => setMounted(true), []);

  const { permissions } = usePermissions();
  const canUseAssistant = permissions.includes("ai:use");
  const assistantPicked = React.useRef(false);

  const title = breadcrumbs[breadcrumbs.length - 1]?.label ?? "Dashboard";
  const firstName = user?.name?.trim().split(/\s+/)[0];
  // The status line under the name (AvailabilityToggle draws nothing for others).
  const hasStatus = !!user?.id && isStaffRole(user.role);

  return (
    // The "Regent" bar (owner's design, 31 Dec 2026): a dark wine bar, gold
    // for what you act on. Left to right: menu, back, the page's name (opens a
    // short list of places), Create and Approvals, search, Ask Veloria, points,
    // alerts, bell, you. Its colours come from app-header.css, which turns the
    // bar into a dark island by re-declaring the colour tokens.
    //
    // `min-w-0` + tight phone gutters keep the bar inside a 360px screen.
    // What survives at each width is decided by the BAR's own width
    // (`@[…]/bar:`), not the screen's: the menu beside it can be open (305px)
    // or folded, and the same screen then leaves very different room. The
    // `md:` and `lg:` rules are the ones tied to things outside the bar (the
    // phone bottom bar, the profile menu's items). A container rule measures
    // the bar INSIDE its side padding (40px less than the bar from `lg`).
    <header
      data-slot="app-header"
      className="regent-bar @container/bar sticky top-0 z-30 flex min-h-14 w-full min-w-0 shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)] sm:gap-2 sm:px-3 md:min-h-16 lg:gap-3 lg:px-5"
    >
      {/* The menu button: the only way into the ~80-item nav on a phone, so it
          stays first at every width.
          min-w-11: the coarse-pointer rule in globals.css guarantees a 44px
          HEIGHT here but not the width (the icon isn't the button's only child,
          so that rule's min-width branch doesn't match), which would otherwise
          leave a 36px-wide sliver to hit. */}
      <SidebarTrigger className="size-9 min-w-11 shrink-0 rounded-full text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground active:scale-[0.94] sm:size-8 sm:min-w-0" />

      {/* Back: the app has no browser bar on a phone (the mobile app, a
          home-screen shortcut), so this is the only way back out of a lead,
          booking, etc. Hidden on sidebar pages. See lib/nav/back-target. */}
      <BackButton />

      {/* The page's name. It opens the pages above this one and the places
          people go most. On a phone it takes the room the bar has left. */}
      <PageSwitcher title={title} parents={breadcrumbs.slice(0, -1)} hrOpsMenu={hrOpsMenu} />

      {/* What you start and what waits on you, together on the left. From a
          tablet up: on a phone Create is the centre button of the bottom bar. */}
      <div className="flex shrink-0 items-center gap-1 max-md:hidden lg:gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" className="regent-gold h-9 shrink-0 gap-1.5 rounded-xl px-3 font-semibold @[600px]/bar:px-3.5" title="Create new">
              <Plus className="size-4" />
              <span className="hidden @[600px]/bar:inline">Create</span>
              <ChevronDown className="hidden size-3.5 opacity-70 @[600px]/bar:block" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-52" align="start" sideOffset={8}>
            <DropdownMenuLabel>Create new</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {CREATE_ACTIONS.map((a) => (
                <DropdownMenuItem key={a.href} asChild>
                  <Link href={a.href} className="cursor-pointer"><a.icon className="mr-2 size-4" /> {a.label}</Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Pending approvals — items awaiting THIS user's action (self-scoped,
            permission-aware). Renders only when there is something to approve. */}
        <PendingApprovalsChip />
      </div>

      {/* The palace drawing: only where there is room to spare. */}
      <div aria-hidden className="regent-vista hidden h-16 min-w-0 max-w-[120px] flex-[1_6_0px] self-end @[1250px]/bar:block" />

      {/* Search: a field while the bar has room; it shrinks before anything
          else does. Below that the magnifier in the cluster opens the same
          palette. */}
      <Button
        variant="outline"
        className="group/search @container/search relative hidden h-10 min-w-32 max-w-[420px] flex-[2_1_0px] justify-start rounded-xl border-border bg-muted/70 pl-10! text-body font-normal text-muted-foreground shadow-none transition-all duration-200 hover:border-primary/40 hover:bg-accent hover:text-foreground @[760px]/bar:flex"
        onClick={() => setCommandOpen(true)}
      >
        <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground transition-colors group-hover/search:text-primary" />
        {/* The field decides by its own width what it has room to say. */}
        <span className="truncate @[200px]/search:pr-12">Search<span className="hidden @[124px]/search:inline"> workspace</span></span>
        <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden h-5 -translate-y-1/2 select-none items-center gap-0.5 rounded-md border border-border bg-muted px-1.5 font-sans text-meta font-medium text-muted-foreground @[200px]/search:flex">
          <span>⌘</span>K
        </kbd>
      </Button>

      <div className="ml-auto flex min-w-0 shrink-0 items-center gap-0.5 sm:gap-1.5 lg:gap-2">
        {/* Search as an icon when the field has no room — search is the fastest
            route to any of the ~80 modules on a phone, so it survives at every
            width. */}
        <Button
          variant="ghost"
          size="icon"
          className="size-9 shrink-0 rounded-full text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground active:scale-[0.94] @[760px]/bar:hidden"
          onClick={() => setCommandOpen(true)}
          aria-label="Search"
        >
          <Search className="size-[18px]" />
        </Button>

        {/* Command palette */}
        <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />

        {/* The assistant, from a small laptop up, named when the bar has room.
            Below that it opens from the profile menu (its item there is
            `lg:hidden`, the mirror of this). Same gate as the panel:
            ai-chat-wrapper.tsx. */}
        {canUseAssistant && (
          <Button
            variant="ghost"
            size="sm"
            className="hidden h-9 shrink-0 gap-1.5 rounded-xl px-2.5 font-semibold text-primary hover:bg-accent hover:text-primary lg:inline-flex"
            onClick={() => window.dispatchEvent(new Event(OPEN_AI_CHAT_EVENT))}
            aria-label="Open Veloria AI Assistant"
            title="Ask Veloria"
          >
            <Sparkles className="size-[18px]" />
            <span className="hidden @[1080px]/bar:inline">Ask Veloria</span>
          </Button>
        )}

        {/* Points and what's new in one pill, while the bar has room. The points
            chip stays mounted when hidden: it is what celebrates new points. */}
        <div className="regent-perks hidden h-10 shrink-0 items-stretch overflow-hidden rounded-xl @[860px]/bar:flex">
          <VelosChip />
          {/* What's new — recent releases; unread dot until first opened */}
          <WhatsNew />
        </div>

        {/* Must-act items for THIS user. Renders nothing when the list is
            empty, so it costs no header space on a clear day. */}
        <ActiveAlertsPopup />

        {/* Notifications */}
        <NotificationPopover />

        <Separator orientation="vertical" className="mx-1 hidden h-7 bg-border @[600px]/bar:block" />

        {/* You. On a wide bar the name shows, with the lead-routing status
            under it as its own small button (it sits over the second line of
            the profile button, so a click on the status opens the status list
            and a click anywhere else opens the profile menu). The profile menu
            always has the status page too. */}
        <div className="relative flex shrink-0 items-center">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              aria-label="Your profile and settings"
              className={cn(
                "relative h-11 min-w-9 shrink-0 gap-2.5 rounded-full p-0.5 transition-all duration-200 active:scale-[0.97] @[1000px]/bar:rounded-2xl @[1000px]/bar:pr-2",
                "hover:bg-accent"
              )}
            >
              <Avatar className="ring-2 ring-primary/75">
                <AvatarImage
                  src={user?.image || undefined}
                  alt={user?.name || ""}
                />
                <AvatarFallback className="bg-primary text-meta font-bold text-primary-foreground">
                  {user?.name
                    ?.split(" ")
                    .map((n) => n[0])
                    .join("")
                    .toUpperCase()
                    .slice(0, 2) || "VG"}
                </AvatarFallback>
              </Avatar>
              {firstName && (
                <span className="hidden min-w-0 flex-col items-start @[1000px]/bar:flex">
                  <span className="max-w-28 truncate text-body font-semibold leading-5 text-foreground">{firstName}</span>
                  {hasStatus && <span className="h-4 w-14 pointer-coarse:hidden" aria-hidden />}
                </span>
              )}
              <ChevronDown className="hidden size-3.5 text-muted-foreground @[1000px]/bar:block" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-56"
            align="end"
            sideOffset={8}
            onCloseAutoFocus={(e) => {
              // The assistant is a sheet. A menu hands focus back to its
              // button as it closes, and a sheet opened before that takes it
              // for "focus left me" and closes again, so it is opened here,
              // once the menu has finished closing.
              if (!assistantPicked.current) return;
              assistantPicked.current = false;
              e.preventDefault();
              window.dispatchEvent(new Event(OPEN_AI_CHAT_EVENT));
            }}
          >
            <DropdownMenuLabel className="font-normal">
              <div className="flex flex-col space-y-1">
                <p className="text-sm font-medium leading-none">
                  {user?.name || "Guest"}
                </p>
                <p className="text-xs leading-none text-muted-foreground">
                  {user?.email || ""}
                </p>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem asChild>
                <Link href="/me/profile" className="cursor-pointer">
                  <User className="mr-2 size-4" />
                  {user?.image ? "My profile" : "Add your photo"}
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/notifications" className="cursor-pointer">
                  <Bell className="mr-2 size-4" />
                  Notifications
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/settings" className="cursor-pointer">
                  <Settings className="mr-2 size-4" />
                  Settings
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/me/security" className="cursor-pointer">
                  <ShieldCheck className="mr-2 size-4" />
                  Security &amp; 2FA
                </Link>
              </DropdownMenuItem>
            </DropdownMenuGroup>

            {/* Click sounds: on for everyone by default, switched off or
                turned down here (per browser). */}
            <DropdownMenuSeparator />
            <SoundMenuItems />

            {/* What the bar does not hold. Theme, the playbook and the
                availability page at every width; the assistant only where the
                bar's own button is hidden. */}
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {/* The assistant's floating button is not shown on a phone (it
                  covered the page under it); this is its way in there. Same
                  gate as the button: ai-chat-wrapper.tsx. */}
              {canUseAssistant && (
                <DropdownMenuItem className="cursor-pointer lg:hidden" onSelect={() => (assistantPicked.current = true)}>
                  <Sparkles className="mr-2 size-4" />
                  Veloria AI Assistant
                </DropdownMenuItem>
              )}
              {/* The status line under the name shows only on a wide bar, and
                  sales roles have no Settings menu: this is their way to go
                  Online / Away everywhere else. */}
              {user?.role && hasPermission(user.role, "leads:read") && (
                <DropdownMenuItem asChild>
                  <Link href="/settings/rep-availability" className="cursor-pointer">
                    <Circle className="mr-2 size-4" />
                    Set availability (Online / Away)
                  </Link>
                </DropdownMenuItem>
              )}
              {mounted && (
                <DropdownMenuItem
                  className="cursor-pointer"
                  onSelect={(e) => {
                    // Keep the menu open so the theme flip is visible in place.
                    e.preventDefault();
                    setTheme(resolvedTheme === "dark" ? "light" : "dark");
                  }}
                >
                  {resolvedTheme === "dark" ? (
                    <Sun className="mr-2 size-4" />
                  ) : (
                    <Moon className="mr-2 size-4" />
                  )}
                  {resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem asChild>
                <Link href="/playbook" className="cursor-pointer">
                  <BookOpen className="mr-2 size-4" />
                  Guided Playbook
                </Link>
              </DropdownMenuItem>
            </DropdownMenuGroup>

            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="cursor-pointer text-destructive focus:text-destructive"
              onClick={() => signOutSafely("/sign-in")}
            >
              <LogOut className="mr-2 size-4" />
              Sign out
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {/* Version footer — build-time app version, muted */}
            <div className="flex items-center justify-center px-2 py-1.5">
              <VersionBadge />
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
          {/* One instance only: it also keeps "last seen" fresh for lead routing
              (it stays mounted when hidden). Not on a touch screen: the line is
              too small for a finger, and the profile menu has the status page.
              It covers only the lower 18px of the 44px button (from 26px
              down), so the button's middle and its name row stay the profile
              menu's: tests/e2e/volume-menu.spec.ts clicks that middle. */}
          <div className="pointer-events-none absolute bottom-0.5 left-[52px] hidden h-4 @[1000px]/bar:flex pointer-coarse:hidden! [&>button]:pointer-events-auto">
            <AvailabilityToggle variant="line" />
          </div>
        </div>
      </div>
    </header>
  );
}
