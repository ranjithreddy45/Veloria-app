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
  UserPlus,
  FileText,
  CalendarCheck,
  Users,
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
import { SidebarTrigger } from "@/components/ui/sidebar";
import { BackButton } from "@/components/layout/back-button";
import { Separator } from "@/components/ui/separator";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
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

export function AppHeader() {
  const pathname = usePathname();
  const { user } = useCurrentUser();
  const breadcrumbs = generateBreadcrumbs(pathname);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => setMounted(true), []);

  const { permissions } = usePermissions();
  const canUseAssistant = permissions.includes("ai:use");
  const assistantPicked = React.useRef(false);

  return (
    // At 375px the eleven controls that live here used to add up to ~500px and
    // pushed the whole page into a sideways scroll. `min-w-0` + tighter mobile
    // gutters keep the bar inside the viewport; the cluster below decides what
    // actually survives at phone width.
    <header className="surface-glass sticky top-0 z-30 flex min-h-14 w-full min-w-0 shrink-0 items-center gap-2 px-2 pt-[env(safe-area-inset-top)] sm:gap-3 sm:px-4 md:top-2 md:mx-2 md:mt-2 md:w-auto md:rounded-[20px]">
      {/* Mobile sidebar trigger — the only way into the ~80-item nav on a
          phone, so it stays first at every width.
          min-w-11: the coarse-pointer rule in globals.css guarantees a 44px
          HEIGHT here but not the width (the icon isn't the button's only child,
          so that rule's min-width branch doesn't match), which would otherwise
          leave a 36px-wide sliver to hit. */}
      <SidebarTrigger className="size-9 min-w-11 shrink-0 rounded-full text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground active:scale-[0.94] sm:-ml-1 sm:size-8 sm:min-w-0" />

      {/* Back: the app has no browser bar on a phone (the mobile app, a
          home-screen shortcut), so this is the only way back out of a lead,
          booking, etc. Hidden on sidebar pages. See lib/nav/back-target. */}
      <BackButton />

      {/* Phone: the brand, as the owner's design has it. The bar's other
          controls come and go by role (approvals, alerts), so the name is the
          second item of a one-line wrapping box: when it does not fit whole it
          drops to a second line that is clipped, instead of being cut short. */}
      <div className="flex h-7 min-w-0 flex-1 flex-wrap overflow-hidden md:hidden">
        <span className="h-7 w-0" aria-hidden />
        <Link href="/dashboard" className="tap-exempt large-title flex h-7 shrink-0 items-center whitespace-nowrap pl-0.5 text-[19px] leading-none text-foreground">
          Veloria Grand
        </Link>
      </div>

      {/* Decorative only — drop it on phones to buy back horizontal room. */}
      <Separator orientation="vertical" className="mr-1 hidden h-4 bg-border/60 md:block" />

      {/* Page Title & Breadcrumbs */}
      <div className="hidden min-w-0 flex-col justify-center md:flex">
        {breadcrumbs.length > 1 && (
          <div className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground/80">
            {breadcrumbs.slice(0, -1).map((crumb, index) => (
              <React.Fragment key={crumb.href}>
                {index > 0 && <span>/</span>}
                <Link href={crumb.href} className="hover:text-foreground transition-colors">
                  {crumb.label}
                </Link>
              </React.Fragment>
            ))}
          </div>
        )}
        <div className="text-sm font-semibold text-foreground leading-tight">
          {breadcrumbs[breadcrumbs.length - 1]?.label}
        </div>
      </div>

      {/* Search, from a wide laptop up: on the left beside the page's name
          (owner's design, 31 Dec 2026). It shrinks before anything else does;
          below that width the magnifier in the cluster opens the same palette. */}
      <Button
        variant="outline"
        className="group/search relative ml-2 hidden h-9 min-w-40 max-w-[360px] flex-1 justify-start rounded-full border-border/70 bg-muted/40 pl-9! text-body font-normal text-muted-foreground shadow-none transition-all duration-200 hover:border-primary/30 hover:bg-muted/70 xl:flex"
        onClick={() => setCommandOpen(true)}
      >
        <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground transition-colors group-hover/search:text-primary" />
        <span className="truncate">Search workspace</span>
        <kbd className="pointer-events-none absolute right-2 top-1/2 flex h-5 -translate-y-1/2 select-none items-center gap-0.5 rounded-md border border-border bg-background/60 px-1.5 font-sans text-meta font-medium text-muted-foreground">
          <span>⌘</span>K
        </kbd>
      </Button>

      <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1 sm:gap-2">
        {/* Quick create — visible shortcut to the most common "new X" forms,
            so staff (esp. on mobile) don't need to hunt for create buttons. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              className="h-9 shrink-0 gap-1.5 rounded-full px-3 shadow-sm"
              title="Create new"
            >
              <Plus className="size-4" />
              <span className="hidden xl:inline">Create</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-52" align="end" sideOffset={8}>
            <DropdownMenuLabel>Create new</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem asChild>
                <Link href="/leads/new" className="cursor-pointer"><UserPlus className="mr-2 size-4" /> Enquiry / Lead</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/quotations/new" className="cursor-pointer"><FileText className="mr-2 size-4" /> Quotation</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/bookings/new" className="cursor-pointer"><CalendarCheck className="mr-2 size-4" /> Booking</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/contacts/new" className="cursor-pointer"><Users className="mr-2 size-4" /> Contact</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/invoices/new" className="cursor-pointer"><FileText className="mr-2 size-4" /> Invoice</Link>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Search icon for mobile — search is the fastest route to any of the
            ~80 modules on a phone, so it survives at every width. */}
        <Button
          variant="ghost"
          size="icon"
          className="size-9 shrink-0 rounded-full text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground active:scale-[0.94] xl:hidden"
          onClick={() => setCommandOpen(true)}
          aria-label="Search"
        >
          <Search className="size-4" />
        </Button>

        {/* Command palette */}
        <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />

        {/* Pending approvals — items awaiting THIS user's action (self-scoped,
            permission-aware). Renders only when there is something to approve,
            and it is an action queue, so it earns a slot even at 375px. */}
        <PendingApprovalsChip />

        {/* Ambient controls. The bar holds only what a person acts on many
            times a day; the rest is one tap away in the profile menu (theme,
            playbook) so the bar fits a 1024px window with every chip showing.
            Availability from a tablet up (it drives lead routing); points and
            what's-new from a wide laptop up. On a phone availability is in the
            profile menu, and Velos has its own page in the nav. */}
        <div className="hidden items-center gap-2 sm:flex">
          <AvailabilityToggle />
          {/* Stays mounted when hidden: it is what celebrates new points. */}
          <div className="hidden items-center gap-2 xl:flex">
            <VelosChip />
            {/* What's new — recent releases; unread dot until first opened */}
            <WhatsNew />
          </div>
        </div>

        {/* The assistant, from a tablet up (owner's design: "Ask Veloria" in
            the bar, not a button floating over the page). On a phone it opens
            from the profile menu. Same gate as the panel: ai-chat-wrapper.tsx. */}
        {canUseAssistant && (
          <Button
            variant="outline"
            size="sm"
            className="hidden h-9 shrink-0 gap-1.5 rounded-full border-primary/25 bg-primary/8 px-2.5 font-semibold text-primary shadow-none hover:bg-primary/15 hover:text-primary sm:inline-flex 2xl:px-3.5"
            onClick={() => window.dispatchEvent(new Event(OPEN_AI_CHAT_EVENT))}
            aria-label="Open Veloria AI Assistant"
            title="Ask Veloria"
          >
            <Sparkles className="size-4" />
            <span className="hidden 2xl:inline">Ask Veloria</span>
          </Button>
        )}

        {/* Must-act items for THIS user. Renders nothing when the list is
            empty, so it costs no header space on a clear day. Sits beside the
            bell because that is where the app already trains people to look —
            it used to float over the bottom-right corner, on top of the AI
            chat button and the last row of every page. */}
        <ActiveAlertsPopup />

        {/* Notifications */}
        <NotificationPopover />

        <Separator orientation="vertical" className="mx-1 hidden h-6 bg-border/60 sm:block" />

        {/* User dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              aria-label="Your profile and settings"
              className={cn(
                "relative h-9 min-w-9 shrink-0 gap-2 rounded-full p-0 transition-all duration-200 active:scale-[0.97] 2xl:pr-2.5",
                "hover:bg-accent"
              )}
            >
              <Avatar size="sm">
                <AvatarImage
                  src={user?.image || undefined}
                  alt={user?.name || ""}
                />
                <AvatarFallback className="bg-primary text-meta text-primary-foreground">
                  {user?.name
                    ?.split(" ")
                    .map((n) => n[0])
                    .join("")
                    .toUpperCase()
                    .slice(0, 2) || "VG"}
                </AvatarFallback>
              </Avatar>
              {user?.name && <span className="hidden max-w-28 truncate text-body font-semibold text-foreground 2xl:inline">{user.name.trim().split(/\s+/)[0]}</span>}
              <ChevronDown className="hidden size-3.5 text-muted-foreground 2xl:block" aria-hidden />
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

            {/* What the bar does not hold. Theme and the playbook at every
                width; the assistant and availability only on a phone, where
                their own controls are hidden. */}
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {/* The assistant's floating button is not shown on a phone (it
                  covered the page under it); this is its way in there. Same
                  gate as the button: ai-chat-wrapper.tsx. */}
              {canUseAssistant && (
                <DropdownMenuItem className="cursor-pointer sm:hidden" onSelect={() => (assistantPicked.current = true)}>
                  <Sparkles className="mr-2 size-4" />
                  Veloria AI Assistant
                </DropdownMenuItem>
              )}
              {/* The availability chip is hidden on phones, and sales roles have
                  no Settings menu: this is their way to go Online / Away. */}
              {user?.role && hasPermission(user.role, "leads:read") && (
                <DropdownMenuItem asChild>
                  <Link href="/settings/rep-availability" className="cursor-pointer sm:hidden">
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
      </div>
    </header>
  );
}
