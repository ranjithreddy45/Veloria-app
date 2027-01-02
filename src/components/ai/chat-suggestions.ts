import type { Permission } from "@/lib/permissions";

const MOST = 5;

/**
 * The questions offered in an empty chat: about the record on screen first,
 * then this person's own work. Only questions the assistant may answer for them.
 */
export function chatSuggestions(can: (p: Permission) => boolean, entityType?: string): string[] {
  const sales = can("leads:read");
  const events = can("operations:read");
  const out: string[] = [];

  if (sales && (entityType === "lead" || entityType === "contact")) {
    out.push("Brief me on this customer before I call", "Write a WhatsApp follow-up for this customer");
  }
  if (events && entityType === "booking") {
    out.push("What is not ready for this event?", "Write a brief of this event to share with the team");
  }
  // Someone who can sell is asked about selling first; the event team about events.
  if (sales) out.push("Who should I call now?", "How far am I from my target, and what will close the gap?");
  if (events) {
    out.push("What is not ready for the events in the next 7 days?", "Which events have no staff or vendors yet?", "Brief me on the next event");
  }
  if (can("tasks:read")) out.push("Which tasks are overdue, and whose are they?");
  if (can("bookings:read")) out.push("Which events are coming up in the next 7 days?");
  if (can("pipeline:read")) out.push("Show me the pipeline summary");
  return out.slice(0, MOST);
}
