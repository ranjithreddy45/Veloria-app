// My Calendar rows that come from LEADS rather than from Task rows.
//
// A follow-up is saved on the lead (Lead.followUpDate), not as a Task. The
// calendar read only Tasks, so on 18 Dec 2026 it showed "Your calendar is
// clear" to every rep while 143 open leads had a follow-up due that month.
// These builders turn leads into the same row shape the agenda already draws.
import type { CalendarTaskDTO } from "@/actions/crm-task.actions";
import { effectiveDue, isUntimedFollowUp } from "@/lib/crm/follow-up-time";
import { istDayKey } from "@/lib/crm/ist-month";

export type MyCalendarSource = "LEAD_FOLLOW_UP" | "LEAD_EVENT" | "BD_VISIT";

export interface MyCalendarItem extends CalendarTaskDTO {
  /** Absent for a real Task row. */
  source?: MyCalendarSource;
  /** No time of day was chosen (follow-up by end of day, or an all-day event). */
  untimed?: boolean;
  /** Whose lead it is; shown on the whole-team view. */
  ownerName?: string | null;
  /** Which hall: the lead's hall, or where a show-around is. Null = not recorded. */
  hallName?: string | null;
  /** A follow-up's lead has an event on this day ("YYYY-MM-DD", India). */
  eventDayKey?: string | null;
}

export type MyCalendarView = "mine" | "team";

interface LeadBits {
  id: string;
  title: string;
  contact: { firstName: string | null; lastName: string | null; company: string | null } | null;
  assignedTo?: { name: string | null } | null;
}

export function leadDisplayName(l: LeadBits): string {
  const n = [l.contact?.firstName, l.contact?.lastName].filter(Boolean).join(" ").trim();
  return n || l.contact?.company || l.title || "Lead";
}

/** A lead's next follow-up as an agenda row. Overdue once its due time has passed. */
export function followUpItem(
  lead: LeadBits & { followUpDate: Date; eventDate?: Date | null },
  now: Date
): MyCalendarItem {
  const due = effectiveDue(lead.followUpDate);
  return {
    id: `lead-fu:${lead.id}`,
    title: `Follow up with ${leadDisplayName(lead)}`,
    taskType: "FOLLOW_UP",
    status: "TODO",
    dueDate: due.toISOString(),
    leadId: lead.id,
    inquiryId: null,
    contactId: null,
    isOverdue: due.getTime() < now.getTime(),
    source: "LEAD_FOLLOW_UP",
    untimed: isUntimedFollowUp(lead.followUpDate),
    ownerName: lead.assignedTo?.name ?? null,
    eventDayKey: lead.eventDate ? istDayKey(lead.eventDate) : null,
  };
}

/** The event day of a lead that has been won. Never "overdue": it is a date, not a to-do. */
export function eventItem(
  lead: LeadBits & { eventDate: Date; eventType: string | null; guestCount: number | null }
): MyCalendarItem {
  const bits = [lead.eventType, typeof lead.guestCount === "number" ? `${lead.guestCount} guests` : null]
    .filter(Boolean)
    .join(" · ");
  return {
    id: `lead-ev:${lead.id}`,
    title: `${leadDisplayName(lead)}${bits ? ` · ${bits}` : ""}`,
    taskType: "EVENT",
    status: "TODO",
    dueDate: lead.eventDate.toISOString(),
    leadId: lead.id,
    inquiryId: null,
    contactId: null,
    isOverdue: false,
    source: "LEAD_EVENT",
    untimed: true,
    ownerName: lead.assignedTo?.name ?? null,
  };
}

/**
 * A rep can also schedule a follow-up or call TASK on a lead. That and the
 * lead's own follow-up date for the same India day are one piece of work, so
 * the lead row gives way to the task. Only to that kind of task: a show-around
 * at 11 does not stand in for "call after the visit" at 5.
 *
 * An open task always covers the lead row. A task ticked done still covers it
 * (ticking must not make a second row pop up beside it), except when the lead
 * has a follow-up at a set time LATER than that task: that is more work still
 * to do today, and hiding it would lose it.
 */
export function withoutFollowUpsCoveredByTasks(
  leadItems: readonly MyCalendarItem[],
  tasks: readonly CalendarTaskDTO[]
): MyCalendarItem[] {
  const same = tasks.filter((t) => t.leadId && (t.taskType === "FOLLOW_UP" || t.taskType === "CALL"));
  return leadItems.filter((i) => {
    if (i.source !== "LEAD_FOLLOW_UP") return true;
    const key = `${i.leadId}|${istDayKey(i.dueDate)}`;
    const covering = same.filter((t) => `${t.leadId}|${istDayKey(t.dueDate)}` === key);
    if (covering.length === 0) return true;
    if (covering.some((t) => t.status !== "DONE")) return false;
    // Only done tasks: the lead row comes back when it is timed and later than all of them.
    return !i.untimed && covering.every((t) => t.dueDate < i.dueDate);
  });
}

/** Rows that are things to do (an event day is a date, not a to-do). */
export function isActionable(i: MyCalendarItem): boolean {
  return i.source !== "LEAD_EVENT";
}
