import type { CSSProperties } from "react";
import { DM_Sans, Newsreader } from "next/font/google";
import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { homeForRole, isExternalRole, isStaffRole } from "@/lib/roles";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { SplitMenu } from "@/components/layout/split-menu";
import { SPLIT_MENU_WIDTH, SPLIT_MENU_WIDTH_CLOSED } from "@/config/menu-areas";
import { getHrOpsMenu } from "@/lib/hr-ops/server/menu";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { seesSalesAccountability } from "@/lib/sales-ops/access.server";
import { chatWatchVisible } from "@/lib/front-desk/mode";
import { fixListHiddenInMenu } from "@/lib/fix-list/page-data.server";
import { AppHeader } from "@/components/layout/app-header";
import { DesignMenu } from "@/components/layout/design-shell/design-menu";
import { DesignHeader } from "@/components/layout/design-shell/design-header";
import { AIChatWrapper } from "@/components/ai/ai-chat-wrapper";
import { PhoneBottomBar } from "@/components/layout/phone-bottom-bar";
import { RelatedWork } from "@/components/layout/related-work";
import { TwoFactorGate } from "@/components/security/two-factor-gate";
import { SessionRevalidator } from "@/components/auth/session-revalidator";
import { RouteStage } from "@/components/motion/route-stage";
import { MotionRuntime } from "@/components/motion/motion-runtime";
import { SoundRuntime } from "@/components/motion/sound-runtime";
import { ViewMemoryProvider } from "@/components/view-memory/view-memory-provider";
import { UrlFilterMemory } from "@/components/view-memory/url-filter-memory";

// The team app's typeface (owner's design, 30 Dec 2026): DM Sans, self-hosted by
// next/font and loaded only on these pages. The customer app, the public pages
// and sign-in keep their own. The family is handed to the page as a variable on
// <body> (globals.css, "Plum workspace"), because menus and dialogs mount on
// <body>, outside this layout's own element.
const dmSans = DM_Sans({ subsets: ["latin"], display: "swap" });

// The page title's serif (owner's design, 1 Jan 2027): Newsreader, loaded the
// same way and handed over as --workspace-serif. Only the content area reads
// it (globals.css, "Interactive design"); the top bar and the menu keep theirs.
const newsreader = Newsreader({ subsets: ["latin"], display: "swap" });

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session?.user) {
    redirect("/sign-in");
  }

  // The staff shell (sidebar, header search, chat) is for staff only. Customers,
  // vendors and venue owners go to their own portal; several (dashboard) pages
  // are not role-gated by middleware, so this is the line that keeps an
  // external login out of the staff UI.
  if (isExternalRole(session.user.role)) {
    redirect(homeForRole(session.user.role));
  }
  if (!isStaffRole(session.user.role)) {
    redirect("/not-authorized");
  }

  // HR-ops short menu switch + admin flag, read once here (never in the client sidebar).
  // Fix list: hidden from the menu while FIX_LIST_MODE is not "on", except for
  // admins / management (src/lib/fix-list/page-data.server.ts).
  const [hrOpsMenuBase, hideFixList, salesAccountability, salesSprint, splitMenu, designShell, designTopBar] = await Promise.all([
    getHrOpsMenu(session.user),
    fixListHiddenInMenu(session.user),
    seesSalesAccountability(session.user),
    // The menu must never break the page: a failed read hides the entry.
    isHrOpsFlagOn("sales_sprint").catch(() => false),
    // The new menu (owner's "B · Split menu"). A failed read keeps the old menu.
    isHrOpsFlagOn("split_menu").catch(() => false),
    // The owner's design of 1 Jan 2027: one plum side menu and a white top bar
    // (src/components/layout/design-shell). On, it takes the place of the menu
    // and the top bar below; off or a failed read leaves both exactly as they are.
    isHrOpsFlagOn("design_shell").catch(() => false),
    // The white top bar of that design is a separate switch: the owner already
    // designed today's dark wine top bar (31 Dec) and it is live, so the new side
    // menu keeps it unless this is also on.
    isHrOpsFlagOn("design_top_bar").catch(() => false),
  ]);
  const hrOpsMenu = { ...hrOpsMenuBase, hideFixList, hideWhatsAppChats: !chatWatchVisible(session.user.role), salesAccountability, salesSprint };

  return (
    // Lists remember each person's filters until they clear them (view-memory).
    <ViewMemoryProvider userId={session.user.id}>
    <SidebarProvider
      className="workspace-ground"
      style={
        designShell
          ? // The design's widths (shell-tokens.css): they step down with the window.
            ({ "--sidebar-width": "var(--ds-rail-w)", "--sidebar-width-icon": "var(--ds-rail-w-mini)" } as CSSProperties)
          : splitMenu
            ? ({ "--sidebar-width": SPLIT_MENU_WIDTH, "--sidebar-width-icon": SPLIT_MENU_WIDTH_CLOSED } as CSSProperties)
            : undefined
      }
    >
      <style>{`body:has(.workspace-ground){--workspace-sans:${dmSans.style.fontFamily};--workspace-serif:${newsreader.style.fontFamily}}`}</style>
      <UrlFilterMemory />
      <SessionRevalidator />
      <MotionRuntime />
      <SoundRuntime />
      {/* First focusable element — lets keyboard users jump past the nav (SC-03). */}
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      {designShell ? <DesignMenu hrOpsMenu={hrOpsMenu} liveTopBar={!designTopBar} /> : splitMenu ? <SplitMenu hrOpsMenu={hrOpsMenu} /> : <AppSidebar hrOpsMenu={hrOpsMenu} />}
      <SidebarInset className="bg-transparent">
        {designShell && designTopBar ? <DesignHeader hrOpsMenu={hrOpsMenu} /> : <AppHeader hrOpsMenu={hrOpsMenu} />}
        {/* Two-factor: bounces a Google/WhatsApp session that still owes a code
            to /two-factor, and shows the "required for your role" banner. */}
        <TwoFactorGate />
        {/* pb: base padding PLUS the iOS home-indicator inset. Installed as a
            PWA there is no browser chrome, so the last row of any page (a Save
            button, the final table row) sat under the home indicator and could
            not be tapped. --sab is 0px in a browser, so desktop is unchanged.
            `overflow-auto` is kept (not switched to overflow-x-hidden) on
            purpose: main stays the scroll container, so a module that still
            overflows scrolls inside this box instead of making the whole
            document slide sideways — and nothing is silently clipped out of
            reach.
            --phone-bar is the phone bottom bar's height (0 from 768px up),
            so the last row of a page ends above it. */}
        <main id="main-content" className="flex-1 overflow-auto px-4 pt-4 pb-[calc(1rem+var(--phone-bar)+max(var(--sab),0px))] sm:px-6 sm:pt-6 sm:pb-[calc(1.5rem+var(--phone-bar)+max(var(--sab),0px))] lg:px-8 lg:pt-8 lg:pb-[calc(2rem+max(var(--sab),0px))]">
          <RouteStage className="mx-auto min-w-0 max-w-[1400px]">
            {children}
            {/* "Related work": where this page usually leads (src/config/related-work.ts). */}
            <RelatedWork hrOpsMenu={hrOpsMenu} />
          </RouteStage>
        </main>
      </SidebarInset>
      <AIChatWrapper />
      {/* Phones only: Dashboard, Leads, Create, My work, Menu. */}
      <PhoneBottomBar hrOpsMenu={hrOpsMenu} />
    </SidebarProvider>
    </ViewMemoryProvider>
  );
}
