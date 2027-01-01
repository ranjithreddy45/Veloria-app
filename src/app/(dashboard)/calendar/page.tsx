import type { Metadata } from "next";

import { getMyCalendarTasks } from "@/actions/crm-task.actions";
import { listAcqVisitsForCalendar } from "@/actions/acq-visit.actions";
import { getMyCalendarLeadItems } from "@/actions/my-calendar.actions";
import { PageHeader } from "@/components/layout/page-header";
import { istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";
import { withoutFollowUpsCoveredByTasks, type MyCalendarItem } from "@/lib/crm/my-calendar";
import { hallsForLeads } from "@/lib/crm/lead-hall.server";
import { shortHallName, type LeadHall } from "@/lib/crm/lead-hall";
import { CalendarMonthStepper, MyCalendar } from "./_components/my-calendar";

export const metadata: Metadata = { title: "My Calendar" };

// ============================================================
// My Calendar: one monthly agenda of what the person has to do.
//  - follow-ups set on leads (Lead.followUpDate: where reps actually set them)
//  - the event days of leads they have won
//  - scheduled CRM tasks (calls, meetings, show-arounds) and BD visits
// Managers can switch between their own and the whole team's.
// Server component does the fetch; the client component handles month
// navigation (via ?month=&year=&view=) and "mark done".
// ============================================================

function clampMonth(v: number, fallback: number): number {
  return Number.isInteger(v) && v >= 1 && v <= 12 ? v : fallback;
}

export default async function MyCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; year?: string; view?: string }>;
}) {
  const sp = await searchParams;
  // India's month: the server clock is UTC.
  const nowIst = istMonthOf();
  const month = clampMonth(Number(sp.month), nowIst.month);
  const yearRaw = Number(sp.year);
  const year = Number.isInteger(yearRaw) && yearRaw >= 2000 && yearRaw <= 2100 ? yearRaw : nowIst.year;

  // The month as India sees it, so something on the 1st (saved at India
  // midnight = 18:30 UTC the day before) is in its own month.
  const { start, end } = istMonthWindow(year, month);
  const from = start.toISOString();
  const to = new Date(end.getTime() - 1).toISOString();

  // BD site visits / meetings / calls appear alongside Sales CRM tasks, so an
  // employee has ONE calendar rather than having to remember which module a
  // commitment came from. listAcqVisitsForCalendar returns a DTO deliberately
  // shaped to match CalendarTaskDTO. Fetched in parallel; any source failing
  // degrades to the others rather than the page.
  const [result, bdVisits, leadRows] = await Promise.all([
    getMyCalendarTasks(from, to),
    listAcqVisitsForCalendar({ from, to }),
    getMyCalendarLeadItems({ month, year, view: sp.view === "mine" ? "mine" : undefined }),
  ]);
  const salesTasks = result.success ? result.data : [];
  // A task on a lead (a show-around, a call) says which hall: the place it was
  // scheduled for, else the hall the lead is about.
  const taskHalls = await hallsForLeads(salesTasks.map((t) => t.leadId ?? "")).catch(
    () => new Map<string, LeadHall>()
  );
  const taskRows: MyCalendarItem[] = [
    ...salesTasks.map((t) => {
      const lead = t.leadId ? taskHalls.get(t.leadId) : undefined;
      return { ...t, hallName: t.location ? shortHallName(t.location) : lead ? shortHallName(lead.name) : null };
    }),
    ...(bdVisits.success ? (bdVisits.data as MyCalendarItem[]) : []),
  ];
  const lead = leadRows.success ? leadRows.data : null;
  const tasks = [...taskRows, ...withoutFollowUpsCoveredByTasks(lead?.items ?? [], taskRows)].sort((a, b) =>
    a.dueDate.localeCompare(b.dueDate)
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="My Calendar"
        description="Plan calls, show-arounds, follow-ups and event days on one schedule. Overdue items are marked in red."
        actions={
          <CalendarMonthStepper
            month={month}
            year={year}
            view={lead?.view ?? "mine"}
            canSeeTeam={lead?.canSeeTeam ?? false}
          />
        }
      />
      <MyCalendar
        tasks={tasks}
        month={month}
        year={year}
        view={lead?.view ?? "mine"}
        canSeeTeam={lead?.canSeeTeam ?? false}
        earlierOverdue={lead?.earlierOverdue ?? 0}
        capped={lead?.capped ?? false}
      />
    </div>
  );
}
