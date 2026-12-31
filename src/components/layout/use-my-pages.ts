"use client";

import { useMemo } from "react";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePermissions } from "@/hooks/use-permissions";
import { sidebarNavigation, filterNavigationByPermissions, applyHrOpsMenu, type HrOpsMenu } from "@/config/navigation";
import { buildMenuAreas, pagesOf } from "@/config/menu-areas";
import { HIDE_NOTHING } from "@/config/nav-more-tools";

/**
 * The pages this person's own menu holds, as hrefs: the same filter as the
 * menu, pages under "More tools" included. The shortcuts outside the menu (the
 * phone bottom bar, the top bar's page switcher) ask this before they show a
 * page, so nobody gets a button that ends in "not authorised".
 */
export function useMyPages(hrOpsMenu?: HrOpsMenu): Set<string> {
  const { user } = useCurrentUser();
  const { permissions } = usePermissions();
  const role = user?.role;
  return useMemo(() => {
    const filtered = filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, hrOpsMenu), permissions, role);
    return new Set(buildMenuAreas(filtered, HIDE_NOTHING).flatMap((a) => pagesOf(a).map((p) => p.href)));
  }, [hrOpsMenu, permissions, role]);
}
