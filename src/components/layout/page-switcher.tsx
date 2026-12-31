"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, CalendarCheck, CalendarDays, Check, ChevronDown, ContactRound, CornerLeftUp, FileText, HandCoins, LayoutDashboard, LayoutGrid, ListChecks, Trophy, type LucideIcon } from "lucide-react";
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
import { useMyPages } from "@/components/layout/use-my-pages";
import type { HrOpsMenu } from "@/config/navigation";

/**
 * The page's name in the top bar (owner's "Regent" header, 31 Dec 2026). It
 * opens a short list: the pages above this one, then the places people go
 * most. A place shows only if the person's own menu holds it.
 */

/** In the order they are offered; the first seven the person can open are shown. */
const PLACES: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/leads", label: "Leads", icon: ContactRound },
  { href: "/my-work", label: "My work", icon: ListChecks },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/sales/dashboard", label: "Sales dashboard", icon: BarChart3 },
  { href: "/sales/sprint", label: "Sales sprint", icon: Trophy },
  { href: "/quotations", label: "Quotations", icon: FileText },
  { href: "/bookings", label: "Bookings", icon: CalendarCheck },
  { href: "/collections", label: "Collections", icon: HandCoins },
];
const MAX_PLACES = 7;
/** A row of the list: a full finger's height on a touch screen. */
const ROW = "cursor-pointer pointer-coarse:min-h-11";

export function PageSwitcher({ title, parents, hrOpsMenu }: { title: string; /** The pages above this one, nearest last. */ parents: { href: string; label: string }[]; hrOpsMenu?: HrOpsMenu }) {
  const pathname = usePathname();
  const mine = useMyPages(hrOpsMenu);
  const { isMobile, state, setOpen, setOpenMobile } = useSidebar();
  // A page already offered under "Back up to" is not listed twice.
  const above = new Set(parents.map((p) => p.href));
  const places = PLACES.filter((p) => (p.href === "/dashboard" || mine.has(p.href)) && !above.has(p.href)).slice(0, MAX_PLACES);
  // On a laptop with the menu already open, "All pages" has nothing to open.
  const menuShut = isMobile || state === "collapsed";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Go to another page"
          title="Go to another page"
          className="group/title flex h-10 min-w-0 shrink items-center gap-1.5 rounded-xl px-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:flex-1 md:px-2"
        >
          <span className="large-title max-w-[17rem] truncate text-[20px] text-foreground lg:text-[22px]">{title}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]/title:rotate-180" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60" align="start" sideOffset={10}>
        {parents.length > 0 && (
          <>
            <DropdownMenuLabel>Back up to</DropdownMenuLabel>
            <DropdownMenuGroup>
              {parents.map((p) => (
                <DropdownMenuItem key={p.href} asChild>
                  <Link href={p.href} className={ROW}><CornerLeftUp className="mr-2 size-4" /> {p.label}</Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel>Go to</DropdownMenuLabel>
        <DropdownMenuGroup>
          {places.map((p) => {
            const here = pathname === p.href;
            return (
              <DropdownMenuItem key={p.href} asChild>
                <Link href={p.href} aria-current={here ? "page" : undefined} className={ROW}>
                  <p.icon className="mr-2 size-4" /> {p.label}
                  {here && <Check className="ml-auto size-4 text-primary" aria-hidden />}
                </Link>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
        {menuShut && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className={ROW} onSelect={() => (isMobile ? setOpenMobile(true) : setOpen(true))}>
              <LayoutGrid className="mr-2 size-4" /> All pages
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
