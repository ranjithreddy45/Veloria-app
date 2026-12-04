"use client";

import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

/**
 * What the signed-in user may do to leads, so list controls they can't use
 * stay hidden (an Event Coordinator can read leads but not change them; only
 * a Sales Head reassigns or deletes). The server still checks every action.
 */
export function useLeadPerms() {
  const { user } = useCurrentUser();
  const role = user?.role ?? "";
  const canUpdate = !!role && hasPermission(role, "leads:update");
  return {
    viewerId: user?.id ?? null,
    canUpdate,
    canAssign: !!role && hasPermission(role, "leads:assign"),
    canDelete: !!role && hasPermission(role, "leads:delete"),
    canConvert: canUpdate && hasPermission(role, "pipeline:update"),
  };
}
