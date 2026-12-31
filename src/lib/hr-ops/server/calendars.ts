// ============================================================
// Loads each person's working calendar for the HR-ops engine: their team
// calendar (HrWorkCalendarMember), else the default calendar, else HR's
// 10:00–19:00 Mon–Sat — plus holidays for their company and their approved
// leave (spec 2.2, 4.1). Read-only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { HR_DEFAULT_CALENDAR, istDayKey, type WorkCalendar } from "../calendar";

const DAY = 86_400_000;

function daysBetween(start: Date, end: Date): string[] {
  const out: string[] = [];
  let t = Date.parse(`${istDayKey(start)}T00:00:00Z`);
  const last = Date.parse(`${istDayKey(end)}T00:00:00Z`);
  for (let i = 0; t <= last && i < 400; i++, t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Calendars for these employees, covering [from, to]. Employees not found get HR's default. */
export async function loadEmployeeCalendars(employeeIds: string[], from: Date, to: Date): Promise<Map<string, WorkCalendar>> {
  const ids = Array.from(new Set(employeeIds));
  const out = new Map<string, WorkCalendar>();
  if (!ids.length) return out;
  const [emps, members, fallback, holidays, leave] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, legalEntityId: true, workLocation: true } }),
    prisma.hrWorkCalendarMember.findMany({ where: { employeeId: { in: ids } }, include: { calendar: true } }),
    prisma.hrWorkCalendar.findFirst({ where: { isDefault: true }, orderBy: { createdAt: "asc" } }),
    prisma.holiday.findMany({ where: { date: { gte: new Date(from.getTime() - DAY), lte: new Date(to.getTime() + DAY) } }, select: { date: true, legalEntityId: true, location: true } }),
    prisma.leaveRequest.findMany({
      where: { employeeId: { in: ids }, status: "APPROVED", startDate: { lte: to }, endDate: { gte: from } },
      select: { employeeId: true, startDate: true, endDate: true },
    }),
  ]);
  const memberCal = new Map(members.map((m) => [m.employeeId, m.calendar]));
  for (const e of emps) {
    const c = memberCal.get(e.id) ?? fallback;
    const base = c ? { workStart: c.workStart, workEnd: c.workEnd, weeklyOffs: c.weeklyOffs } : HR_DEFAULT_CALENDAR;
    const hol = holidays
      .filter((h) => (h.legalEntityId == null || h.legalEntityId === e.legalEntityId) && (h.location == null || !e.workLocation || h.location.trim().toLowerCase() === e.workLocation.trim().toLowerCase()))
      // Holiday dates are stored as dates (midnight UTC) — read the UTC date.
      .map((h) => h.date.toISOString().slice(0, 10));
    // Any day touched by approved leave counts as leave (half days included — the safe side for reminders).
    const lv = leave.filter((l) => l.employeeId === e.id).flatMap((l) => daysBetween(l.startDate, l.endDate));
    out.set(e.id, { ...base, holidays: hol, leaveDays: lv });
  }
  for (const id of ids) if (!out.has(id)) out.set(id, HR_DEFAULT_CALENDAR);
  return out;
}

/** The calendar for each user (through their Employee record), for quiet hours. */
export async function loadUserCalendars(userIds: string[], from: Date, to: Date): Promise<Map<string, WorkCalendar>> {
  const emps = await prisma.employee.findMany({ where: { userId: { in: Array.from(new Set(userIds)) }, deletedAt: null }, select: { id: true, userId: true } });
  const byEmp = await loadEmployeeCalendars(emps.map((e) => e.id), from, to);
  const out = new Map<string, WorkCalendar>();
  for (const e of emps) if (e.userId) out.set(e.userId, byEmp.get(e.id) ?? HR_DEFAULT_CALENDAR);
  for (const u of userIds) if (!out.has(u)) out.set(u, HR_DEFAULT_CALENDAR);
  return out;
}
