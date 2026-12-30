import { isQueueLayout, type QueueLayout } from "@/lib/crm/lead-queue-params";

// ============================================================
// The Leads page opens on the view each person used last.
// ------------------------------------------------------------
// Kept in a cookie (not the browser's local store) so the server can draw the
// right view first time, with no flash of the list and no second load. The
// person's id is part of the value: on a shared computer the next person does
// not inherit someone else's view.
// Pure and safe in the browser.
// ============================================================

export const LEAD_VIEW_COOKIE = "vg-leads-view";

export function leadViewCookieValue(userId: string, layout: QueueLayout): string {
  return `${userId}:${layout}`;
}

/** The view this person used last, or null (never chose one, or someone else's cookie). */
export function rememberedLeadView(cookie: string | null | undefined, userId: string | null | undefined): QueueLayout | null {
  if (!cookie || !userId) return null;
  const at = cookie.lastIndexOf(":");
  if (at < 0 || cookie.slice(0, at) !== userId) return null;
  const layout = cookie.slice(at + 1);
  return isQueueLayout(layout) ? layout : null;
}

/**
 * The view to open when the address names none.
 * - Focus and Agenda need their switch on.
 * - A link that asks for one kind of lead ("Overdue", "No next step") never
 *   opens on the Agenda: that shows one day, and would hide most of them.
 */
export function openingLeadView(remembered: QueueLayout | null, asked: { show: boolean; moreViews: boolean }): QueueLayout {
  if (!remembered) return "list";
  if ((remembered === "focus" || remembered === "agenda") && !asked.moreViews) return "list";
  if (remembered === "agenda" && asked.show) return "list";
  return remembered;
}
