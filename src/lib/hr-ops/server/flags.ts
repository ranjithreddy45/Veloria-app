// ============================================================
// HR-ops runtime switches (HrOpsFlag rows; missing row = off). Kept apart from
// context.ts so jobs and tests can read a flag without loading sign-in.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";

export const HR_OPS_FLAGS = {
  tasks: "tasks",
  outbound: "outbound",
  checklists: "checklists",
  eod: "eod",
  recruitment: "recruitment",
  hire_reviews: "hire_reviews",
  scorecard: "scorecard",
  integrity: "integrity",
  dashboards: "dashboards",
  reports: "reports",
  simple_home: "simple_home",
  attendance_guard: "attendance_guard",
  finance_ops: "finance_ops",
  sales_accountability: "sales_accountability",
  sales_sprint: "sales_sprint",
  split_menu: "split_menu",
  leads_views: "leads_views",
  lead_desk: "lead_desk",
  design_shell: "design_shell",
  design_top_bar: "design_top_bar",
} as const;
export type HrOpsFlagKey = (typeof HR_OPS_FLAGS)[keyof typeof HR_OPS_FLAGS];

export const HR_OPS_FLAG_LABEL: Record<HrOpsFlagKey, string> = {
  tasks: "HR tasks (assign, track, verify), with reminders and escalations",
  outbound: "Send HR-ops emails (production only; in-app messages are always on)",
  checklists: "Recurring checklists (daily, weekly, monthly) and recurring tasks",
  eod: "End-of-day report, with its reminders and management's daily summary",
  recruitment: "Recruitment accountability: requisitions, hiring deadlines, management clocks, conflict-of-interest controls",
  hire_reviews: "New-employee reviews at day 7, 15, 30, 60, 90 and 180, and the new employee's own feedback",
  scorecard: "The monthly HR scorecard (13 KPIs), disputes and explanations. Scores never trigger pay or disciplinary action",
  integrity: "Integrity checks: neutral flags for management review (duplicates, bulk changes, repeated extensions and more)",
  dashboards: "Dashboards: HR home, recruitment, Management Attention Required and individual views; every number opens its records",
  reports: "Reports: the eleven HR reports with CSV download, and their scheduled delivery (a title and a link only)",
  simple_home: "Simple HR home (release 2): the Today page, one To-decide list and the short menu. Off = the release 1 pages and menu",
  attendance_guard: "Attendance with photo and location: a live photo and an on-site location to punch, a reason and a manager's approval when away, nobody approves their own attendance, and corrections past the monthly limit go to Management",
  finance_ops: "Finance controls (docs/finance-ops): every payment goes through a Monday/Thursday run that only the MD approves, a vendor is paid only with an approved order, a bill and Event Operations' confirmation, a changed bank account holds the vendor's payments, and receipts cannot be edited, deleted or back-dated",
  sales_accountability: "Sales accountability: missed follow-ups go to the Head of Sales with a daily list, only the Head of Sales and management change targets, deleted leads need a reason and are kept until reviewed, and Won leads need a payment or a reason",
  sales_sprint: "Sales sprint (Sales → Sales sprint): the level the team is chasing today, a \"what if we close…\" sum over the open quotations, and three deals to focus on. It only shows and suggests; it awards nothing",
  split_menu: "New menu for the whole team app: a plum strip of areas (Sales & leads, Bookings, Finance and so on) with a panel of that area's pages, and an \"All apps\" window with search. Off = the old side menu. It only changes the menu: every person still sees exactly the pages they could open before",
  leads_views: "Leads page: two more ways to look at the same leads, beside List and Board. Focus = the list with the chosen lead beside it, to call, note and move to the next one without opening each lead. Agenda = leads by the day and time of their next step. Off = List and Board only. It changes nothing about who sees or may change a lead",
  lead_desk: "Lead page as a sales desk: one lead in tabs. Overview shows what is due, a place to log the call and set the next follow-up, the payment still to collect, and Next lead. The 8 steps move to the Booking tab; calls, notes, timeline and scores keep their own tabs. Off = the long lead page. It changes nothing about who sees or may change a lead",
  design_shell: "New side menu for the whole team app (the owner's design of 1 Jan 2027): one plum side menu (Workspace, Sales & bookings, Manage, your pinned pages) and an \"All apps\" window that lists every page by area. On, it takes the place of the current menu; the top bar stays as it is today unless the white top bar switch below is also on. Off = the menu as it is today. It only changes the menu: every person still sees exactly the pages they could open before",
  design_top_bar: "White top bar from the 1 Jan 2027 design (page's place, search, bell), in place of today's dark wine top bar. Works only while the new side menu switch is on. Off = today's top bar",
};

export async function isHrOpsFlagOn(key: HrOpsFlagKey): Promise<boolean> {
  const row = await prisma.hrOpsFlag.findUnique({ where: { key }, select: { enabled: true } });
  return row?.enabled === true;
}
