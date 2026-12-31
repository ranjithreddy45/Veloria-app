"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ContactRound, LayoutDashboard, ListChecks, Menu, Plus, type LucideIcon } from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePermissions } from "@/hooks/use-permissions";
import { sidebarNavigation, filterNavigationByPermissions, applyHrOpsMenu, type HrOpsMenu } from "@/config/navigation";
import { buildMenuAreas, pagesOf } from "@/config/menu-areas";
import { HIDE_NOTHING } from "@/config/nav-more-tools";
import { CREATE_ACTIONS } from "@/components/layout/create-actions";

/**
 * The phone bottom bar (owner's design): Dashboard, Leads, Create, My work,
 * Menu, always under the thumb. Below 768px only, the width at which the menu
 * becomes a slide-over, so "Menu" here and the top bar's button open the same
 * thing.
 *
 * Its height is `--phone-bar` (globals.css): the page's bottom padding and the
 * other bars pinned to the bottom (bulk select, the playbook player) add it,
 * so nothing ends up underneath.
 *
 * A page shows here only if the person's own menu holds it: someone with no
 * Leads page gets four buttons, not a button that ends in "not authorised".
 */

const ITEM =
  "tap-exempt flex min-h-12 flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium leading-none text-muted-foreground transition-colors active:bg-accent/60 aria-[current=page]:font-bold aria-[current=page]:text-primary";

function PageLink({ href, label, icon: Icon, on }: { href: string; label: string; icon: LucideIcon; on: boolean }) {
  return (
    <li className="flex flex-1">
      <Link href={href} aria-current={on ? "page" : undefined} className={ITEM}>
        <Icon className="size-[21px] shrink-0" strokeWidth={on ? 2.3 : 1.9} aria-hidden />
        <span>{label}</span>
      </Link>
    </li>
  );
}

export function PhoneBottomBar({ hrOpsMenu }: { hrOpsMenu?: HrOpsMenu } = {}) {
  const pathname = usePathname();
  const { user } = useCurrentUser();
  const { permissions } = usePermissions();
  const { openMobile, setOpenMobile } = useSidebar();

  // The same filter as the menu, pages hidden under "More tools" included.
  const filtered = filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, hrOpsMenu), permissions, user?.role);
  const mine = new Set(buildMenuAreas(filtered, HIDE_NOTHING).flatMap((a) => pagesOf(a).map((p) => p.href)));
  const at = (href: string) => pathname === href || pathname.startsWith(href + "/");

  return (
    <nav
      aria-label="Quick navigation"
      className="phone-bar surface-glass fixed inset-x-0 bottom-0 z-40 border-t border-border/70 pb-[max(var(--sab),0px)] shadow-[0_-8px_24px_-14px_rgb(60_20_40/0.22)] md:hidden print:hidden"
    >
      <ul className="mx-auto flex h-[3.75rem] max-w-lg items-center px-1.5">
        <PageLink href="/dashboard" label="Dashboard" icon={LayoutDashboard} on={pathname === "/dashboard"} />
        {mine.has("/leads") && <PageLink href="/leads" label="Leads" icon={ContactRound} on={at("/leads")} />}
        <li className="flex flex-1 items-center justify-center">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Create new"
                className="tap-exempt flex size-[46px] items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-md shadow-primary/30 transition-transform active:scale-[0.94]"
              >
                <Plus className="size-[23px]" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56" side="top" align="center" sideOffset={12}>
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
        </li>
        {mine.has("/my-work") && <PageLink href="/my-work" label="My work" icon={ListChecks} on={at("/my-work")} />}
        <li className="flex flex-1">
          <button type="button" onClick={() => setOpenMobile(true)} aria-expanded={openMobile} aria-haspopup="dialog" className={ITEM}>
            <Menu className="size-[21px] shrink-0" strokeWidth={1.9} aria-hidden />
            <span>Menu</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
