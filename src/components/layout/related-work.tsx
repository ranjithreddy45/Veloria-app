"use client";

// ============================================================
// RelatedWork: the quiet line at the end of a staff page.
// ------------------------------------------------------------
//   Related work   Follow-ups ↗   Pipeline ↗   Quotations ↗
//
// Mounted ONCE, in the staff layout under the page (src/app/(dashboard)/
// layout.tsx). Which page leads where is one list: src/config/related-work.ts.
//
// A link is shown only when the signed-in person's menu holds that page: the
// same filter the menu itself runs (permissions, role, switches), so the line
// never offers a page that would turn the person away. The page's own access
// check is untouched; this only decides what to show.
//
// A page that turned the person away shows no line: one the menu lists for
// others but not for them, and the staff "Page not found" screen (hidden by
// CSS on its mark, globals.css "Related work").
//
// On a phone the words "Related work" are left out and the links wrap.
// Not printed.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight } from "lucide-react";

import { relatedWorkFor } from "@/config/related-work";
import {
  applyHrOpsMenu,
  filterNavigationByPermissions,
  sidebarNavigation,
  type HrOpsMenu,
  type NavItem,
} from "@/config/navigation";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePermissions } from "@/hooks/use-permissions";
import { LOOK_RELATED, LOOK_RELATED_LINK } from "@/lib/ui/workspace-look";

/** Every address in a menu: the entries, and the pages under them. */
function addressesOf(items: NavItem[], into: Set<string> = new Set()): Set<string> {
  for (const item of items) {
    into.add(item.href);
    if (item.children) addressesOf(item.children, into);
  }
  return into;
}

export function RelatedWork({ hrOpsMenu }: { hrOpsMenu?: HrOpsMenu | null }) {
  const pathname = usePathname() ?? "";
  const { user } = useCurrentUser();
  const { permissions } = usePermissions();
  const role = user?.role;

  const links = React.useMemo(() => {
    if (!role) return [];
    const menu = filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, hrOpsMenu), permissions, role);
    // The whole menu, before this person's filter: a page it lists that this
    // person's menu does not hold gets no line (the page has turned them away).
    return relatedWorkFor(pathname, addressesOf(menu), addressesOf(sidebarNavigation));
    // `permissions` is a new array on every render; it only changes with the role.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, role, hrOpsMenu]);

  if (links.length === 0) return null;

  return (
    <nav aria-label="Related work" data-slot="related-work" className={`${LOOK_RELATED} mt-[clamp(15px,1.4vw,23px)] print:hidden`}>
      <span className="max-sm:hidden">Related work</span>
      {links.map((link) => (
        <Link key={link.href} href={link.href} className={LOOK_RELATED_LINK}>
          {link.title}
          <ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
        </Link>
      ))}
    </nav>
  );
}
