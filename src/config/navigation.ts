// ============================================================
// Sidebar Navigation Configuration
// ============================================================

import { FRANCHISE_MODULE_ENABLED, LEAD_OPS_PAGES_ENABLED, PROJECTS_MODULE_ENABLED, TEAM_CHAT_ENABLED } from "@/config/feature-flags";
import { isVenueScopedRole } from "@/lib/roles";
import { isCompanyWidePath } from "@/lib/crm-denials/routes";

export interface NavItem {
  title: string;
  href: string;
  icon: string;
  permissions: string[];
  children?: NavItem[];
  /** A group that starts open in the sidebar even when you are not on one of its pages. */
  defaultOpen?: boolean;
  /** Hidden from anyone holding one of these: for an entry those people already have inside a group. */
  unlessPermissions?: string[];
}

export const sidebarNavigation: NavItem[] = [
  {
    title: "Dashboard",
    href: "/dashboard",
    icon: "LayoutDashboard",
    permissions: ["dashboard:read"],
  },
  {
    title: "My Work",
    href: "/my-work",
    icon: "ClipboardList",
    permissions: ["dashboard:read"],
  },
  // Fix list (22 Dec 2026, docs/fix-list/SPEC.md): every staff member's CRM
  // records that need correcting. Empty permissions = shown to everyone; the
  // page decides what each person sees (src/lib/fix-list/access.ts). While
  // FIX_LIST_MODE is not "on" the dashboard layout sets hideFixList for
  // anyone but admins / management (applyHrOpsMenu drops this entry).
  {
    title: "Fix list",
    href: "/fix-list",
    icon: "ListChecks",
    permissions: [],
  },
  // Team Chat — behind TEAM_CHAT_ENABLED (see src/config/feature-flags.ts).
  ...(TEAM_CHAT_ENABLED
    ? [
        {
          title: "Team Chat",
          href: "/chat",
          icon: "MessagesSquare",
          permissions: ["dashboard:read"],
        } satisfies NavItem,
      ]
    : []),
  {
    title: "Playbook",
    href: "/playbook",
    icon: "Workflow",
    permissions: ["dashboard:read"],
  },
  // Sales sprint for everyone (owner, 30 Dec 2026: "Open Sales sprint to all
  // staff"). People who can open leads already have it under Sales CRM, so
  // this top-level entry is only for those who cannot. Dropped with the
  // other one while the `sales_sprint` switch is off.
  {
    title: "Sales sprint",
    href: "/sales/sprint",
    icon: "Zap",
    permissions: [],
    unlessPermissions: ["leads:read"],
  },
  {
    title: "BD CRM",
    href: "/bd/dashboard",
    icon: "Building2",
    permissions: ["owners:read"],
    children: [
      {
        title: "Dashboard",
        href: "/bd/dashboard",
        icon: "LayoutDashboard",
        permissions: ["owners:read"],
      },
      {
        title: "Leads",
        href: "/bd/leads",
        icon: "Inbox",
        permissions: ["owners:read"],
      },
      {
        title: "Deal Board",
        href: "/bd/deals",
        icon: "Kanban",
        permissions: ["owners:read"],
      },
      {
        title: "Contracts",
        href: "/bd/contracts",
        icon: "FileText",
        permissions: ["owners:read"],
      },
      {
        title: "Properties",
        href: "/bd/properties",
        icon: "Building2",
        permissions: ["owners:read"],
      },
      {
        title: "Hall Owners",
        href: "/owners",
        icon: "Users",
        permissions: ["owners:read"],
      },
    ],
  },
  {
    title: "Sales CRM",
    href: "/contacts",
    icon: "Users",
    permissions: ["contacts:read", "leads:read"],
    children: [
      {
        title: "Dashboard",
        href: "/sales/dashboard",
        icon: "LayoutDashboard",
        permissions: ["leads:read"],
      },
      {
        // Today's short version of the month. Dropped while the `sales_sprint` switch is off.
        title: "Sales sprint",
        href: "/sales/sprint",
        icon: "Zap",
        permissions: ["leads:read"],
      },
      {
        // One CRM per team: Wedding / Corporate / Social side by side.
        title: "Team Dashboard",
        href: "/sales/teams",
        icon: "Users",
        permissions: ["leads:read"],
      },
      {
        title: "Reports",
        href: "/sales/reports",
        icon: "BarChart3",
        permissions: ["leads:read"],
      },
      {
        // Head of Sales and management only, while sales_accountability is on.
        title: "Accountability",
        href: "/sales/accountability",
        icon: "ClipboardList",
        permissions: ["leads:read"],
      },
      {
        title: "My Calendar",
        href: "/calendar",
        icon: "Calendar",
        permissions: ["leads:read"],
      },
      {
        title: "Enquiry",
        href: "/contacts",
        icon: "Contact",
        permissions: ["contacts:read"],
      },
      {
        title: "Leads",
        href: "/leads",
        icon: "UserPlus",
        permissions: ["leads:read"],
      },
      {
        // Who is waiting for a reply on WhatsApp (docs/whatsapp-front-desk/SPEC.md).
        // Hidden while CHAT_WATCH_MODE is not "on", except for the owner.
        title: "WhatsApp Chats",
        href: "/whatsapp/chats",
        icon: "MessagesSquare",
        permissions: ["whatsapp:read"],
      },
      // Lead-ops sub-modules — behind LEAD_OPS_PAGES_ENABLED (see
      // src/config/feature-flags.ts). Flip the flag to bring them back.
      ...(LEAD_OPS_PAGES_ENABLED
        ? [
            {
              title: "Speed-to-Lead",
              href: "/leads/sla",
              icon: "Zap",
              permissions: ["leads:read"],
            },
            {
              title: "SLA War-Room",
              href: "/leads/war-room",
              icon: "Siren",
              permissions: ["leads:read"],
            },
            {
              title: "Missed Calls",
              href: "/leads/missed-calls",
              icon: "PhoneMissed",
              permissions: ["leads:read"],
            },
            {
              title: "Cooling Leads",
              href: "/leads/cooling",
              icon: "Snowflake",
              permissions: ["leads:read"],
            },
          ]
        : []),
      {
        title: "Public Quotes",
        href: "/settings/public-quotes",
        icon: "Calculator",
        permissions: ["publicquotes:read"],
      },
      {
        title: "Follow-ups",
        href: "/leads/followups",
        icon: "CalendarClock",
        permissions: ["leads:read"],
      },
      {
        title: "Web Inquiries",
        href: "/inquiries",
        icon: "Inbox",
        permissions: ["leads:read"],
      },
      {
        title: "Pipeline",
        href: "/pipeline",
        icon: "Kanban",
        permissions: ["pipeline:read"],
      },
      {
        title: "Quotations",
        href: "/quotations",
        icon: "Calculator",
        permissions: ["quotes:read"],
      },
      {
        title: "Contracts",
        href: "/contracts",
        icon: "FileSignature",
        permissions: ["contracts:read"],
      },
      {
        title: "Approvals",
        href: "/approvals",
        icon: "ShieldCheck",
        permissions: ["leads:read", "contacts:read"],
      },
    ],
  },
  {
    title: "Engagement",
    href: "/crm/cadences",
    icon: "Activity",
    // /crm/* is gated by communications:read in middleware; gate the nav on the
    // same permission so we never advertise a link that bounces to /not-authorized.
    permissions: ["communications:read", "whatsapp:read"],
    children: [
      {
        title: "Inbox",
        href: "/crm/inbox",
        icon: "Inbox",
        permissions: ["communications:read"],
      },
      {
        title: "Cadences",
        href: "/crm/cadences",
        icon: "ListOrdered",
        permissions: ["communications:read"],
      },
      {
        title: "Sales Signals",
        href: "/crm/signals",
        icon: "Activity",
        permissions: ["communications:read"],
      },
      {
        title: "Email Insights",
        href: "/crm/email-tracking",
        icon: "MailOpen",
        permissions: ["communications:read"],
      },
      {
        title: "WhatsApp",
        href: "/whatsapp",
        icon: "MessageCircle",
        permissions: ["whatsapp:read"],
      },
      {
        title: "WhatsApp Console",
        href: "/whatsapp/console",
        icon: "MessagesSquare",
        permissions: ["whatsapp:read"],
      },
      {
        title: "Catalog Funnel",
        href: "/whatsapp/catalog",
        icon: "Package",
        permissions: ["whatsapp:read"],
      },
      {
        title: "SMS",
        href: "/crm/sms",
        icon: "MessageSquare",
        permissions: ["sms:read"],
      },
      {
        title: "Call Log",
        href: "/crm/calls",
        icon: "Phone",
        permissions: ["communications:read"],
      },
    ],
  },
  {
    title: "Bookings",
    href: "/bookings",
    icon: "CalendarCheck",
    permissions: ["bookings:read"],
    children: [
      {
        title: "All Bookings",
        href: "/bookings",
        icon: "List",
        permissions: ["bookings:read"],
      },
      {
        title: "Calendar",
        href: "/bookings/calendar",
        icon: "Calendar",
        permissions: ["bookings:read"],
      },
      {
        title: "Slot Availability",
        href: "/availability",
        icon: "CalendarClock",
        permissions: ["bookings:read"],
      },
      {
        title: "Sell-Down Board",
        href: "/availability/sell-down",
        icon: "Target",
        permissions: ["bookings:read"],
      },
      {
        title: "Site Visits",
        href: "/site-visits",
        icon: "CalendarCheck",
        permissions: ["tastings:read"],
      },
      {
        title: "Guest Draw",
        href: "/admin/draw",
        icon: "Gift",
        permissions: ["bookings:read"],
      },
      {
        title: "Customer Concierge",
        href: "/concierge",
        icon: "MessagesSquare",
        permissions: ["bookings:read"],
      },
    ],
  },
  // Projects — behind PROJECTS_MODULE_ENABLED (see src/config/feature-flags.ts).
  // Flip the flag to bring the whole band back.
  ...(PROJECTS_MODULE_ENABLED
    ? [
        {
          title: "Projects",
          href: "/projects",
          icon: "Building2",
          permissions: ["projects:read"],
          children: [
            { title: "Venues", href: "/projects", icon: "Building2", permissions: ["projects:read"] },
            { title: "Portfolio", href: "/projects/portfolio", icon: "BarChart3", permissions: ["projects:read"] },
            { title: "CapEx Rate Card", href: "/projects/rate-card", icon: "Calculator", permissions: ["projects:read"] },
            { title: "Vendors", href: "/projects/vendors", icon: "Truck", permissions: ["projects:read"] },
          ],
        },
      ]
    : []),
  {
    title: "Operations",
    href: "/tasks",
    icon: "Cog",
    permissions: ["tasks:read", "vendors:read", "resources:read", "staff:read", "bookings:read"],
    children: [
      {
        // CR-001: same Bookings dataset, second entry point under Operations.
        title: "Bookings / Event List",
        href: "/bookings",
        icon: "CalendarCheck",
        permissions: ["bookings:read"],
      },
      {
        title: "Tasks",
        href: "/tasks",
        icon: "CheckSquare",
        permissions: ["tasks:read"],
      },
      {
        title: "Task Templates",
        href: "/tasks/templates",
        icon: "Copy",
        permissions: ["tasks:read"],
      },
      {
        title: "Vendors",
        href: "/vendors",
        icon: "Store",
        permissions: ["vendors:read"],
      },
      {
        title: "Resources",
        href: "/resources",
        icon: "Boxes",
        permissions: ["resources:read"],
      },
      {
        title: "Staff",
        href: "/staff",
        icon: "UserCog",
        permissions: ["staff:read"],
      },
      {
        title: "SOP Templates",
        href: "/settings/sop-templates",
        icon: "FileCheck",
        permissions: ["sop:read"],
      },
    ],
  },
  // New operational modules (banded under Delivery & Ops / Sales).
  {
    title: "Event Operations",
    href: "/beo",
    icon: "ClipboardList",
    permissions: ["beo:read", "kitchen:read"],
    children: [
      { title: "Function Sheets (BEO)", href: "/beo", icon: "FileText", permissions: ["beo:read"] },
      { title: "Kitchen & F&B", href: "/kitchen", icon: "UtensilsCrossed", permissions: ["kitchen:read"] },
    ],
  },
  {
    title: "Supply Chain",
    href: "/procurement",
    icon: "Package",
    permissions: ["procurement:read", "logistics:read"],
    children: [
      { title: "Procurement", href: "/procurement", icon: "Package", permissions: ["procurement:read"] },
      { title: "Logistics & Dispatch", href: "/logistics", icon: "Truck", permissions: ["logistics:read"] },
    ],
  },
  {
    title: "Support",
    href: "/support",
    icon: "Inbox",
    permissions: ["support:read"],
    children: [
      { title: "Tickets", href: "/support", icon: "Inbox", permissions: ["support:read"] },
    ],
  },
  {
    title: "Recruitment",
    href: "/recruitment",
    icon: "Briefcase",
    permissions: ["recruit:read"],
    children: [
      { title: "Overview", href: "/recruitment", icon: "Gauge", permissions: ["recruit:read"] },
      { title: "Job Openings", href: "/recruitment/jobs", icon: "Briefcase", permissions: ["recruit:read"] },
      { title: "Candidates", href: "/recruitment/candidates", icon: "Users", permissions: ["recruit:read"] },
      { title: "Applications", href: "/recruitment/applications", icon: "ClipboardList", permissions: ["recruit:read"] },
      { title: "Offers", href: "/recruitment/offers", icon: "FileSignature", permissions: ["recruit:read"] },
      { title: "Background Checks", href: "/recruitment/bgv", icon: "ShieldCheck", permissions: ["recruit:read"] },
    ],
  },
  // HR accountability (docs/hr-ops). The menu shows to hr:read holders (HR,
  // admins); what each person may see and do is decided by HR-ops role grants
  // on the server. Assignees without hr:read reach their tasks from the
  // notification link. Behind the "tasks" switch (HR-ops settings).
  {
    title: "HR accountability",
    href: "/hr-ops/tasks",
    icon: "ClipboardList",
    permissions: ["hr:read"],
    children: [
      // Phase 6 (behind the "dashboards" and "reports" switches; while
      // "dashboards" is off, /hr-ops still opens the task list).
      { title: "HR dashboard", href: "/hr-ops", icon: "LayoutDashboard", permissions: ["hr:read"] },
      { title: "Management attention", href: "/hr-ops/attention", icon: "AlertTriangle", permissions: ["hr:read"] },
      { title: "Recruitment dashboard", href: "/hr-ops/recruitment/dashboard", icon: "BarChart3", permissions: ["hr:read"] },
      { title: "HR reports", href: "/hr-ops/reports", icon: "BarChart3", permissions: ["hr:read"] },
      { title: "HR tasks", href: "/hr-ops/tasks", icon: "ClipboardList", permissions: ["hr:read"] },
      { title: "HR checklists", href: "/hr-ops/checklists", icon: "ListChecks", permissions: ["hr:read"] },
      { title: "End-of-day report", href: "/hr-ops/eod", icon: "NotebookPen", permissions: ["hr:read"] },
      { title: "Recruitment accountability", href: "/hr-ops/recruitment", icon: "Briefcase", permissions: ["hr:read"] },
      { title: "New-employee reviews", href: "/hr-ops/reviews", icon: "UserCheck", permissions: ["hr:read"] },
      { title: "HR scorecard", href: "/hr-ops/scorecard", icon: "Gauge", permissions: ["hr:read"] },
      { title: "Integrity review", href: "/hr-ops/integrity", icon: "ShieldCheck", permissions: ["hr:read"] },
      { title: "HR records", href: "/hr-ops/records", icon: "FileText", permissions: ["hr:read"] },
      { title: "HR approvals", href: "/hr-ops/approvals", icon: "CheckCircle2", permissions: ["hr:read"] },
      { title: "HR-ops settings", href: "/hr-ops/settings", icon: "Settings", permissions: ["hr:read"] },
    ],
  },
  // Employee self-service — visible to EVERY signed-in employee (empty
  // permissions = always shown), independent of the HR-admin nav below.
  // These MUST live under /me, not /people: ROUTE_PERMISSIONS gates the whole
  // "/people" prefix on hr:read, which STAFF does not hold — so /people/* links
  // here would render in the sidebar but dead-end at /not-authorized.
  {
    title: "My HR",
    href: "/me/attendance",
    icon: "Contact",
    permissions: [],
    children: [
      { title: "My profile", href: "/me/profile", icon: "Contact", permissions: [] },
      { title: "My Attendance", href: "/me/attendance", icon: "Clock", permissions: [] },
      { title: "My Leave", href: "/me/leave", icon: "CalendarCheck", permissions: [] },
      { title: "My Payslips", href: "/me/payslips", icon: "FileText", permissions: [] },
      // KRA sheet from HR / the manager + the employee's supporting documents.
      // HR, KRA managers and reporting managers switch employees on the page.
      { title: "My KRA", href: "/me/kra", icon: "Target", permissions: [] },
      // HR-ops Phase 6 (A5): one's own tasks, checklist and scorecard figures,
      // and a manager's team. /hr-ops is not hr:read-gated (middleware lets
      // every internal user in; the page checks HR-ops grants), so staff
      // reach it here. Says so when the "dashboards" switch is off.
      { title: "My HR view", href: "/hr-ops/me", icon: "LayoutDashboard", permissions: [] },
      // HR-ops hiring, for people who take part without hr:read: Department
      // Heads raise and follow their department's requests; approvers,
      // interviewers and evaluators do their part. Same pattern as My HR view:
      // no menu permission, the page checks HR-ops grants and says what to do
      // when the person has no part. Says so when "recruitment" is off.
      { title: "Hiring requests", href: "/hr-ops/recruitment", icon: "Briefcase", permissions: [] },
      { title: "My part in hiring", href: "/hr-ops/recruitment/my-part", icon: "UserCheck", permissions: [] },
      { title: "My Reimbursements", href: "/me/reimbursements", icon: "Receipt", permissions: [] },
      // Claims waiting on THIS user's approval (level 1 / level 2 approvers).
      { title: "My Approvals", href: "/me/approvals", icon: "CheckCircle2", permissions: [] },
      // Leave + attendance corrections routed to this user as reporting manager.
      // /people/leave/approvals and /people/attendance/regularizations are
      // hr:read-gated, so non-HR heads approve their team here.
      { title: "Team Requests", href: "/me/team-requests", icon: "Users", permissions: [] },
      // Company policies that need every employee's read-acknowledgement
      // (/people/documents is hr:read-gated).
      { title: "Company Policies", href: "/me/documents", icon: "FileText", permissions: [] },
      // The handbook is for everyone. Its route is open (dashboard:read
      // override in permissions.ts) but it used to be linked only from the
      // hr:read-gated People section, so ordinary staff never saw it exist.
      { title: "Employee Handbook", href: "/people/handbook", icon: "BookOpen", permissions: [] },
      { title: "Help Desk", href: "/me/helpdesk", icon: "MessageCircle", permissions: [] },
      // Self-service two-factor enrolment. Lives under /me so every staff role
      // can reach it (the /settings tree is settings:read-gated in middleware).
      { title: "Security & 2FA", href: "/me/security", icon: "ShieldCheck", permissions: [] },
      // Own email switches (e.g. Employee Punch-ins). The route is open to all
      // staff (dashboard:read override in permissions.ts); the Settings menu
      // that also lists it is hidden from most roles.
      { title: "My Notifications", href: "/settings/notifications", icon: "Bell", permissions: [] },
      // Online / Busy / Away for lead routing. The header chip is hidden on
      // phones and sales roles have no Settings menu.
      { title: "My Availability", href: "/settings/rep-availability", icon: "Activity", permissions: ["leads:read"] },
    ],
  },
  // People split into focused sub-modules so the team finds things fast.
  {
    title: "People",
    href: "/people",
    icon: "Users",
    permissions: ["hr:read"],
    children: [
      { title: "Directory", href: "/people", icon: "Contact", permissions: ["hr:read"] },
      { title: "Org Chart", href: "/people/org", icon: "Network", permissions: ["hr:read"] },
      { title: "Joining & Exits", href: "/people/lifecycle", icon: "UserPlus", permissions: ["hr:read"] },
      { title: "Documents", href: "/people/documents", icon: "FileText", permissions: ["hr:read"] },
      // Readable by ALL staff (route override in permissions.ts) — a handbook
      // that only HR can open defeats its purpose.
      { title: "Employee Handbook", href: "/people/handbook", icon: "FileText", permissions: ["dashboard:read"] },
    ],
  },
  {
    title: "Time & Attendance",
    href: "/people/attendance",
    icon: "Clock",
    permissions: ["hr:read"],
    children: [
      { title: "Attendance", href: "/people/attendance", icon: "Clock", permissions: ["hr:read"] },
      { title: "Muster", href: "/people/attendance/muster", icon: "ClipboardList", permissions: ["hr:read"] },
      { title: "Leave", href: "/people/leave", icon: "CalendarCheck", permissions: ["hr:read"] },
      { title: "Comp-off", href: "/people/leave/comp-off", icon: "CalendarClock", permissions: ["hr:read"] },
      { title: "Holidays", href: "/people/leave/holidays", icon: "CalendarHeart", permissions: ["hr:admin"] },
      { title: "Shifts", href: "/people/shifts", icon: "CalendarClock", permissions: ["hr:read"] },
      { title: "Timesheets", href: "/people/timesheets", icon: "Clock", permissions: ["hr:read"] },
      { title: "Attendance Policy", href: "/people/attendance/policy", icon: "ShieldCheck", permissions: ["hr:admin"] },
    ],
  },
  {
    title: "Performance",
    href: "/people/performance",
    icon: "Target",
    permissions: ["hr:read"],
    children: [
      { title: "Reviews", href: "/people/performance", icon: "Target", permissions: ["hr:read"] },
      { title: "OKRs", href: "/people/okr", icon: "Gauge", permissions: ["hr:read"] },
      { title: "Engagement", href: "/people/engagement", icon: "Star", permissions: ["hr:read"] },
      { title: "Learning", href: "/people/lms", icon: "Award", permissions: ["hr:read"] },
    ],
  },
  {
    title: "HR Admin",
    href: "/people/analytics",
    icon: "ShieldCheck",
    permissions: ["hr:read"],
    children: [
      { title: "Analytics", href: "/people/analytics", icon: "BarChart3", permissions: ["hr:read"] },
      { title: "Reports", href: "/people/reports", icon: "FileText", permissions: ["hr:read"] },
      { title: "Help Desk", href: "/people/helpdesk", icon: "MessageCircle", permissions: ["hr:read"] },
      { title: "Change Requests", href: "/people/requests", icon: "Inbox", permissions: ["hr:approve"] },
      { title: "Compensation", href: "/people/compensation", icon: "IndianRupee", permissions: ["hr:read"] },
      { title: "Pay Grades", href: "/people/settings/grades", icon: "Award", permissions: ["hr:admin"] },
      { title: "Required Documents", href: "/people/settings/required-docs", icon: "FileCheck", permissions: ["hr:admin"] },
      { title: "Reminders", href: "/people/settings/reminders", icon: "Bell", permissions: ["hr:admin"] },
      { title: "Settings", href: "/people/settings", icon: "Settings", permissions: ["hr:admin"] },
    ],
  },
  {
    title: "Payroll",
    href: "/people/payroll",
    icon: "IndianRupee",
    permissions: ["hr:payroll", "hr:read"],
    children: [
      { title: "Attendance Sheet", href: "/people/payroll/attendance-sheet", icon: "ClipboardList", permissions: ["hr:payroll"] },
      { title: "Payroll Runs", href: "/people/payroll", icon: "CreditCard", permissions: ["hr:payroll"] },
      { title: "Disbursement", href: "/people/payroll/disbursement", icon: "Banknote", permissions: ["hr:payroll"] },
      { title: "Salary Advances", href: "/people/payroll/advances", icon: "DollarSign", permissions: ["hr:payroll"] },
      { title: "Arrears", href: "/people/payroll/arrears", icon: "ListOrdered", permissions: ["hr:payroll"] },
      { title: "Reimbursements", href: "/people/payroll/reimbursements", icon: "Receipt", permissions: ["hr:payroll"] },
      { title: "Recurring Pay", href: "/people/payroll/recurring", icon: "Repeat", permissions: ["hr:payroll"] },
      { title: "Statutory Registers", href: "/people/payroll/registers", icon: "ClipboardList", permissions: ["hr:payroll"] },
      { title: "Statutory Config", href: "/people/payroll/statutory-config", icon: "Landmark", permissions: ["hr:payroll"] },
      { title: "Gratuity", href: "/people/gratuity", icon: "Gift", permissions: ["hr:payroll"] },
      { title: "Full & Final", href: "/people/payroll/fnf", icon: "FileInput", permissions: ["hr:payroll"] },
      { title: "Pay Components", href: "/people/payroll/settings", icon: "Settings", permissions: ["hr:payroll"] },
      { title: "Reimbursement Approvers", href: "/people/payroll/reimbursements/approvers", icon: "UserCheck", permissions: ["hr:admin"] },
    ],
  },
  {
    title: "Catalog",
    href: "/packages",
    icon: "Package",
    permissions: ["packages:read", "pricing:read", "menu:read", "inventory:read", "rentals:read"],
    children: [
      {
        title: "Packages",
        href: "/packages",
        icon: "Gift",
        permissions: ["packages:read"],
      },
      {
        title: "Menu",
        href: "/menu",
        icon: "UtensilsCrossed",
        permissions: ["menu:read"],
      },
      {
        title: "Pricing",
        href: "/pricing",
        icon: "DollarSign",
        permissions: ["pricing:read"],
      },
      {
        title: "Yield Pricing",
        href: "/pricing/yield",
        icon: "TrendingUp",
        permissions: ["pricing:read"],
      },
      {
        title: "Date Demand",
        href: "/pricing/demand",
        icon: "CalendarHeart",
        permissions: ["pricing:read"],
      },
      {
        title: "Inventory",
        href: "/inventory",
        icon: "Warehouse",
        permissions: ["inventory:read"],
      },
      {
        title: "Rentals",
        href: "/rentals",
        icon: "Truck",
        permissions: ["rentals:read"],
      },
    ],
  },
  // Finance split into focused sub-modules (banded under one "Finance" section
  // in the sidebar) so the long single dropdown is easy to scan.
  // finance-ops (docs/finance-ops): the daily money screens in one group, first in
  // the Finance band and open by default, so they aren't buried under Payables.
  // The group leaves the menu while the `finance_ops` switch is off, and the pages
  // themselves say who they are for.
  {
    title: "Finance controls",
    href: "/finance/accountability",
    icon: "ShieldCheck",
    permissions: ["finance:read", "payouts:read"],
    defaultOpen: true,
    children: [
      // Who holds what, who acted on time, and the full history (MD and Finance).
      { title: "Accountability", href: "/finance/accountability", icon: "ClipboardList", permissions: ["finance:read"] },
      { title: "Finance today", href: "/finance/today", icon: "CalendarCheck", permissions: ["payouts:read"] },
      { title: "Daily close", href: "/finance/daily-close", icon: "Receipt", permissions: ["payouts:read"] },
      { title: "Payment runs", href: "/finance/payment-runs", icon: "Wallet", permissions: ["payouts:read"] },
      { title: "Approve payments", href: "/finance/approve-payments", icon: "ShieldCheck", permissions: ["payouts:read"] },
      // The MD's money screen (MD and Finance; the page says so to anyone else).
      { title: "Money at a glance", href: "/finance/money", icon: "Gauge", permissions: ["finance:read"] },
      { title: "Payments due", href: "/finance/money/known-payments", icon: "CalendarRange", permissions: ["finance:read"] },
      // Margin on each booking sold this month and the costs still to record. Listed here for
      // Finance; every team member reaches the same page from the Sales dashboard's Margin tile.
      { title: "Costs & margin", href: "/finance/costs", icon: "Percent", permissions: ["finance:read"] },
    ],
  },
  {
    title: "Accounting",
    href: "/finance",
    icon: "Scale",
    permissions: ["finance:read"],
    children: [
      { title: "General Ledger", href: "/finance", icon: "Scale", permissions: ["finance:read"] },
      { title: "Bank & Reconcile", href: "/finance/bank", icon: "Landmark", permissions: ["finance:read"] },
      // Month-wise bank statements + every vendor payment made that month.
      { title: "Monthly Transactions", href: "/finance/monthly", icon: "CalendarRange", permissions: ["finance:read"] },
      { title: "Reports", href: "/finance/reports", icon: "TrendingUp", permissions: ["finance:read"] },
      { title: "Event Profitability", href: "/finance/reports/event-profitability", icon: "TrendingUp", permissions: ["finance:read"] },
      { title: "Tax & Compliance", href: "/finance/tax", icon: "Percent", permissions: ["finance:read"] },
      // Fully approved employee expense claims, ready to pay.
      { title: "Reimbursements", href: "/finance/reimbursements", icon: "Receipt", permissions: ["finance:read"] },
    ],
  },
  {
    title: "Treasury & Planning",
    href: "/finance/command-center",
    icon: "Gauge",
    permissions: ["finance:read"],
    children: [
      { title: "Command Center", href: "/finance/command-center", icon: "Gauge", permissions: ["finance:read"] },
      { title: "Cash Flow", href: "/finance/cash-flow", icon: "LineChart", permissions: ["finance:read"] },
      { title: "Budgets", href: "/finance/budgets", icon: "Calculator", permissions: ["finance:read"] },
      { title: "Anomalies", href: "/finance/anomalies", icon: "ShieldCheck", permissions: ["finance:read"] },
    ],
  },
  {
    title: "Billing",
    href: "/invoices",
    icon: "FileText",
    permissions: ["invoices:read", "payments:read"],
    children: [
      { title: "Invoices", href: "/invoices", icon: "FileText", permissions: ["invoices:read"] },
      { title: "Payments", href: "/payments", icon: "CreditCard", permissions: ["payments:read"] },
      // What is owed, when it falls due and by salesperson (owner, 30 Dec 2026: off the dashboard).
      // Shown to the people the page itself lets in (collectionsScopeFor): Finance and management,
      // and the sales team. The route still needs invoices:read.
      { title: "Collections", href: "/collections", icon: "CalendarClock", permissions: ["finance:read", "quotes:create"] },
      // finance-ops step 4: property leads see money due on their own events (the page says so to other roles).
      { title: "Money due on events", href: "/collections/events", icon: "Wallet", permissions: ["invoices:read"] },
    ],
  },
  {
    title: "Payables & Assets",
    href: "/payouts",
    icon: "Banknote",
    permissions: ["payouts:read", "commissions:read", "insurance:read", "finance:read"],
    children: [
      { title: "Payouts", href: "/payouts", icon: "Banknote", permissions: ["payouts:read"] },
      { title: "Vendor Bills", href: "/payouts/bills", icon: "Receipt", permissions: ["payouts:read"] },
      // Every vendor on a confirmed event, with quoted cost, paid and outstanding.
      { title: "Vendor Payments", href: "/payouts/vendor-payments", icon: "Wallet", permissions: ["payouts:read"] },
      { title: "Commissions", href: "/commissions", icon: "Percent", permissions: ["commissions:read"] },
      { title: "Payroll", href: "/finance/payroll", icon: "Banknote", permissions: ["finance:read"] },
      { title: "Fixed Assets", href: "/finance/assets", icon: "Boxes", permissions: ["finance:read"] },
      { title: "Insurance", href: "/insurance", icon: "Shield", permissions: ["insurance:read"] },
    ],
  },
  {
    title: "Marketing",
    href: "/campaigns",
    icon: "Megaphone",
    permissions: ["campaigns:read", "referrals:read", "social:read", "loyalty:read", "marketing:read", "accounts:read"],
    children: [
      {
        title: "Campaigns",
        href: "/campaigns",
        icon: "Send",
        permissions: ["campaigns:read"],
      },
      {
        title: "Win-back",
        href: "/marketing/winback",
        icon: "History",
        permissions: ["marketing:read"],
      },
      {
        title: "Corporate Accounts",
        href: "/accounts",
        icon: "Building2",
        permissions: ["accounts:read"],
      },
      {
        title: "Loyalty",
        href: "/loyalty",
        icon: "Star",
        permissions: ["loyalty:read"],
      },
      {
        title: "Referrals",
        href: "/referrals",
        icon: "Gift",
        permissions: ["referrals:read"],
        children: [
          {
            title: "All Referrals",
            href: "/referrals",
            icon: "List",
            permissions: ["referrals:read"],
          },
          {
            title: "Dashboard",
            href: "/referrals/dashboard",
            icon: "LayoutDashboard",
            permissions: ["referrals:read"],
          },
          {
            title: "Leaderboard",
            href: "/referrals/leaderboard",
            icon: "Trophy",
            permissions: ["referrals:read"],
          },
          {
            title: "Partner Portal",
            href: "/referrals/partners",
            icon: "Handshake",
            permissions: ["referrals:read"],
          },
          {
            title: "Rewards",
            href: "/referrals/rewards",
            icon: "Gift",
            permissions: ["referrals:rewards"],
          },
          {
            title: "Assets",
            href: "/referrals/assets",
            icon: "Image",
            permissions: ["referrals:assets"],
          },
        ],
      },
    ],
  },
  {
    title: "Analytics",
    href: "/reports",
    icon: "BarChart3",
    permissions: ["dashboard:analytics", "analytics:read", "forecast:read", "budget:read", "surveys:read", "reviews:read", "performance:read", "competitors:read", "quality:read"],
    children: [
      {
        title: "Reports",
        href: "/reports",
        icon: "BarChart3",
        permissions: ["dashboard:analytics"],
      },
      {
        title: "Marketing",
        href: "/marketing",
        icon: "Megaphone",
        permissions: ["analytics:read"],
      },
      {
        title: "Campaigns (spend)",
        href: "/marketing/campaigns",
        icon: "Target",
        permissions: ["marketing:read"],
      },
      {
        title: "Marketing attribution",
        href: "/reports/marketing-attribution",
        icon: "Target",
        permissions: ["leads:read"],
      },
      {
        title: "Brochures",
        href: "/marketing/brochures",
        icon: "FileImage",
        permissions: ["marketing:read"],
      },
      {
        title: "Analytics",
        href: "/analytics",
        icon: "LineChart",
        permissions: ["analytics:read"],
      },
      {
        title: "Quality & Six Sigma",
        href: "/quality",
        icon: "Activity",
        permissions: ["quality:read"],
      },
      {
        title: "Performance",
        href: "/performance",
        icon: "Gauge",
        permissions: ["performance:read"],
        children: [
          {
            title: "KRA Scorecards",
            href: "/performance/kra",
            icon: "ClipboardList",
            permissions: ["performance:read"],
          },
          {
            title: "Velos",
            href: "/performance/velos",
            icon: "Sparkles",
            permissions: ["performance:read"],
          },
          {
            title: "Scores",
            href: "/performance/scores",
            icon: "BarChart3",
            permissions: ["performance:read"],
          },
          {
            title: "Leaderboard",
            href: "/performance/leaderboard",
            icon: "Trophy",
            permissions: ["performance:read"],
          },
          {
            title: "Badges",
            href: "/performance/badges",
            icon: "Medal",
            permissions: ["performance:read"],
          },
          {
            title: "Vendors",
            href: "/performance/vendors",
            icon: "Users",
            permissions: ["performance:read"],
          },
          {
            title: "Incentives",
            href: "/performance/incentives",
            icon: "Gift",
            permissions: ["performance:manage"],
          },
        ],
      },
      {
        title: "Agent Activity",
        href: "/analytics/agents",
        icon: "UserCog",
        permissions: ["performance:read"],
      },
      {
        title: "Anomalies",
        href: "/analytics/anomalies",
        icon: "AlertOctagon",
        permissions: ["analytics:read"],
      },
      {
        title: "Forecast",
        href: "/analytics/forecast",
        icon: "TrendingUp",
        permissions: ["forecast:read"],
      },
      {
        title: "Budget",
        href: "/analytics/budget",
        icon: "Calculator",
        permissions: ["budget:read"],
      },
      {
        title: "Competitors",
        href: "/competitors",
        icon: "Swords",
        permissions: ["competitors:read"],
      },
      {
        title: "Surveys",
        href: "/surveys",
        icon: "ClipboardList",
        permissions: ["surveys:read"],
      },
      {
        title: "Reviews",
        href: "/reviews",
        icon: "Star",
        permissions: ["reviews:read"],
      },
      {
        title: "Feedback",
        href: "/feedback",
        icon: "MessageSquare",
        permissions: ["reviews:read"],
      },
    ],
  },
  {
    title: "Documents",
    href: "/documents",
    icon: "FolderOpen",
    permissions: ["documents:read"],
  },
  {
    title: "Gallery",
    href: "/gallery",
    icon: "Image",
    permissions: ["gallery:read"],
  },
  // Franchise — behind FRANCHISE_MODULE_ENABLED (see src/config/feature-flags.ts).
  ...(FRANCHISE_MODULE_ENABLED
    ? [
        {
          title: "Franchise",
          href: "/franchise",
          icon: "Network",
          permissions: ["franchise:read"],
          children: [
            {
              title: "Partners",
              href: "/franchise",
              icon: "Store",
              permissions: ["franchise:read"],
            },
            {
              title: "New Partner",
              href: "/franchise/new",
              icon: "UserPlus",
              permissions: ["franchise:onboard"],
            },
          ],
        } satisfies NavItem,
      ]
    : []),
  {
    title: "Settings",
    href: "/settings",
    icon: "Settings",
    permissions: ["settings:read", "users:read"],
    children: [
      {
        title: "Venues",
        href: "/settings/venues",
        icon: "MapPin",
        permissions: ["settings:venues"],
      },
      {
        title: "Business Contact",
        href: "/settings/business-contact",
        icon: "Phone",
        permissions: ["settings:venues"],
      },
      {
        title: "Customer Content",
        href: "/settings/customer-content",
        icon: "FileText",
        permissions: ["settings:venues"],
      },
      {
        title: "Pipeline",
        href: "/settings/pipeline",
        icon: "Kanban",
        permissions: ["pipeline:manage"],
      },
      {
        title: "Contract Templates",
        href: "/settings/contract-templates",
        icon: "FileSignature",
        permissions: ["settings:templates"],
      },
      {
        title: "Users",
        href: "/settings/users",
        icon: "Users",
        permissions: ["users:read"],
      },
      {
        title: "Roles & Permissions",
        href: "/settings/roles",
        icon: "ShieldCheck",
        permissions: ["users:manage-roles"],
      },
      { title: "Privacy & Consent", href: "/settings/privacy", icon: "ShieldCheck", permissions: ["users:manage-roles"] },
      {
        // One Customer Relationship Manager per venue + monthly venue targets.
        title: "Venue CRMs & Targets",
        href: "/settings/venue-crm",
        icon: "Target",
        permissions: ["settings:venues"],
      },
      {
        // Owner logins for the venue portal: lead / booking counts only.
        title: "Venue Owners",
        href: "/settings/venue-owners",
        icon: "Building2",
        permissions: ["venue-owners:manage"],
      },
      {
        title: "Email Templates",
        href: "/settings/email-templates",
        icon: "Mail",
        permissions: ["email-templates:read"],
      },
      {
        title: "Workflows",
        href: "/settings/workflows",
        icon: "Workflow",
        permissions: ["workflows:read"],
      },
      {
        title: "Integrations",
        href: "/settings/integrations",
        icon: "Plug",
        permissions: ["settings:read"],
      },
      {
        title: "Integration Health",
        href: "/settings/integrations/health",
        icon: "PlugZap",
        permissions: ["settings:read"],
      },
      {
        title: "System Health",
        href: "/settings/system-health",
        icon: "Activity",
        // ADMIN + SUPER_ADMIN only (the page re-checks the role itself).
        permissions: ["users:manage-roles"],
      },
      {
        title: "Google Ads",
        href: "/settings/google-ads",
        icon: "Target",
        permissions: ["settings:read"],
      },
      {
        title: "OTA Syndication",
        href: "/settings/integrations/ota",
        icon: "Store",
        permissions: ["settings:read"],
      },
      {
        title: "Emergency Response",
        href: "/settings/emergency",
        icon: "AlertTriangle",
        permissions: ["emergency:read"],
      },
      {
        title: "Notifications",
        href: "/settings/notifications",
        icon: "Bell",
        permissions: ["dashboard:read"],
      },
      {
        title: "Activity Log",
        href: "/settings/activity-log",
        icon: "History",
        permissions: ["settings:read"],
      },
      {
        title: "Escalation Rules",
        href: "/settings/escalation-rules",
        icon: "AlertTriangle",
        permissions: ["escalations:manage"],
      },
      {
        title: "Referral Rules",
        href: "/settings/referral-rules",
        icon: "Award",
        permissions: ["referrals:manage"],
      },
      {
        title: "Assignment Rules",
        href: "/settings/assignment-rules",
        icon: "Route",
        permissions: ["leads:read"],
      },
      {
        title: "Smart Routing",
        href: "/settings/routing",
        icon: "Route",
        // /settings/routing rides the broad /settings -> settings:read middleware
        // gate; visibility-gate the nav on the same key so we never advertise a
        // link that would bounce to /not-authorized.
        permissions: ["settings:read"],
      },
      {
        // Wedding / Corporate / Social teams: members, heads, auto-routing.
        title: "Sales Teams",
        href: "/settings/sales-teams",
        icon: "Users",
        permissions: ["leads:assign"],
      },
      {
        title: "Rep Availability",
        href: "/settings/rep-availability",
        icon: "UserCog",
        permissions: ["leads:read"],
      },
      {
        title: "WhatsApp Auto-Catalog",
        href: "/settings/whatsapp-catalog",
        icon: "Package",
        permissions: ["settings:update"],
      },
      {
        title: "Macros",
        href: "/settings/macros",
        icon: "Zap",
        permissions: ["contacts:read", "leads:read"],
      },
      {
        title: "Scoring Rules",
        href: "/settings/scoring-rules",
        icon: "Target",
        permissions: ["settings:read"],
      },
      {
        title: "Approval Rules",
        href: "/settings/approval-rules",
        icon: "ShieldCheck",
        permissions: ["settings:read"],
      },
      {
        title: "Webforms",
        href: "/settings/webforms",
        icon: "FileInput",
        permissions: ["settings:read"],
      },
      {
        title: "Blueprints",
        href: "/settings/blueprints",
        icon: "Workflow",
        permissions: ["settings:read"],
      },
    ],
  },
];

// ============================================================
// HR-ops short menu (release 2, docs/hr-ops/release/SIMPLE_HR_BRIEF.md §2).
// Behind the HR-ops switch `simple_home`; off = the release-1 menu above,
// exactly. The server works out the switch and the viewer's HR-ops roles once
// per load (src/lib/hr-ops/server/menu.ts) and passes them in as plain data.
// Showing an entry is never the access check: every page keeps its own.
// ============================================================

/** What the sidebar needs to know about HR-ops. Plain data, built on the server. */
export interface HrOpsMenu {
  /** The `simple_home` switch. */
  simpleHome: boolean;
  /** canAdministerHrOps: unscoped CEO/Management, or a Super Admin while nobody holds that (bootstrap). */
  isAdmin: boolean;
  /** The viewer's HR-ops roles, any scope (for showing entries only). */
  roles: string[];
  /**
   * Drop the "Fix list" entry: set on the server (fixListHiddenInMenu) while
   * FIX_LIST_MODE is not "on" for anyone but admins / management.
   */
  hideFixList?: boolean;
  /** Drop "WhatsApp Chats" while the chat watch is not on (chatWatchVisible in src/lib/front-desk/mode.ts). */
  hideWhatsAppChats?: boolean;
  /** Is the viewer the Head of Sales or management, with `sales_accountability` on? Otherwise its page is dropped. */
  salesAccountability?: boolean;
  /** The `finance_ops` switch. false drops its pages from the menu; absent leaves the menu alone. */
  financeOps?: boolean;
  /** The `sales_sprint` switch. false drops its page from the menu; absent leaves the menu alone. */
  salesSprint?: boolean;
}

/** Pages that only work while the `finance_ops` switch is on. */
export const FINANCE_OPS_HREFS = new Set([
  "/finance/today",
  "/finance/daily-close",
  "/finance/payment-runs",
  "/finance/approve-payments",
  "/finance/money",
  "/finance/money/known-payments",
  "/finance/accountability",
  "/finance/costs",
  "/collections/events",
]);

/** Shown only when `HrOpsMenu.salesAccountability` is true. */
export const SALES_ACCOUNTABILITY_HREF = "/sales/accountability";

/** Shown unless `HrOpsMenu.salesSprint` is false. In the menu twice: under Sales CRM, and at the top for people without leads. */
export const SALES_SPRINT_HREF = "/sales/sprint";

/** The fix list's sidebar entry (hidden by `HrOpsMenu.hideFixList`). */
export const FIX_LIST_HREF = "/fix-list";
/** Hidden by `HrOpsMenu.hideWhatsAppChats`. */
export const WHATSAPP_CHATS_HREF = "/whatsapp/chats";

/** The release-1 group the short menu replaces, and the My HR rows it folds in. */
const HR_OPS_GROUP_HREF = "/hr-ops/tasks";
const FOLDED_INTO_HIRING = new Set(["/hr-ops/recruitment", "/hr-ops/recruitment/my-part"]);
/** Tasks: HR roles, Verifier, Management, Auditor (brief §2). */
const TASK_ROLES = ["CEO", "MANAGEMENT", "HR_HEAD", "HR_EXECUTIVE", "RECRUITER", "VERIFIER", "AUDITOR"];
/** Numbers: the HR dashboard's readers (dashboards.ts HR_READ_ROLES). */
const NUMBERS_ROLES = ["CEO", "MANAGEMENT", "HR_HEAD", "VERIFIER", "AUDITOR"];

/** The short HR group for this viewer. */
export function hrShortMenu(m: HrOpsMenu): NavItem {
  const has = (roles: string[]) => m.roles.some((r) => roles.includes(r));
  const children: NavItem[] = [
    // Today works for everyone: HR staff get "Do today", management "To decide", anyone else their own part.
    { title: "Today", href: "/hr-ops/today", icon: "CalendarCheck", permissions: [] },
    // A task role shows it; otherwise the release-1 rule (hr:read) still does. Assignees also reach it from My Work.
    { title: "Tasks", href: "/hr-ops/tasks", icon: "ClipboardList", permissions: has(TASK_ROLES) ? [] : ["hr:read"] },
    // Department Heads, approvers, interviewers and evaluators take part without hr:read; the page checks.
    { title: "Hiring", href: "/hr-ops/recruitment", icon: "Briefcase", permissions: [] },
  ];
  if (has(NUMBERS_ROLES)) children.push({ title: "Numbers", href: "/hr-ops", icon: "BarChart3", permissions: [] });
  if (m.isAdmin) children.push({ title: "Settings", href: "/hr-ops/settings", icon: "Settings", permissions: [] });
  return { title: "HR", href: "/hr-ops/today", icon: "ClipboardList", permissions: [], children };
}

/**
 * The menu with HR-ops applied: unchanged while `simple_home` is off; with it
 * on, the HR accountability group becomes the short "HR" group and My HR's
 * hiring rows fold into its Hiring entry.
 */
export function applyHrOpsMenu(items: NavItem[], m: HrOpsMenu | null | undefined): NavItem[] {
  let base = m?.hideFixList ? items.filter((item) => item.href !== FIX_LIST_HREF) : items;
  if (m?.hideWhatsAppChats) {
    base = base.map((item) =>
      item.children?.some((c) => c.href === WHATSAPP_CHATS_HREF)
        ? { ...item, children: item.children.filter((c) => c.href !== WHATSAPP_CHATS_HREF) }
        : item
    );
  }
  if (m?.salesAccountability === false) {
    base = base.map((item) =>
      item.children?.some((c) => c.href === SALES_ACCOUNTABILITY_HREF)
        ? { ...item, children: item.children.filter((c) => c.href !== SALES_ACCOUNTABILITY_HREF) }
        : item
    );
  }
  if (m?.salesSprint === false) {
    base = base
      .filter((item) => item.href !== SALES_SPRINT_HREF)
      .map((item) =>
        item.children?.some((c) => c.href === SALES_SPRINT_HREF)
          ? { ...item, children: item.children.filter((c) => c.href !== SALES_SPRINT_HREF) }
          : item
      );
  }
  if (m?.financeOps === false) {
    base = base
      .map((item) =>
        item.children?.some((c) => FINANCE_OPS_HREFS.has(c.href))
          ? { ...item, children: item.children.filter((c) => !FINANCE_OPS_HREFS.has(c.href)) }
          : item
      )
      // "Finance controls" holds nothing else, so the whole group goes with them.
      .filter((item) => item.children?.length !== 0);
  }
  if (!m?.simpleHome) return base;
  return base.map((item) => {
    if (item.href === HR_OPS_GROUP_HREF && item.children) return hrShortMenu(m);
    if (item.children?.some((c) => FOLDED_INTO_HIRING.has(c.href))) {
      return { ...item, children: item.children.filter((c) => !FOLDED_INTO_HIRING.has(c.href)) };
    }
    return item;
  });
}

/**
 * Filter navigation items based on user's permissions.
 * An item is visible if the user has ANY of its required permissions.
 */
export function filterNavigationByPermissions(
  items: NavItem[],
  userPermissions: string[],
  /**
   * The user's role. For a venue-scoped role (Customer Relationship Manager)
   * company-wide pages it is redirected away from (src/lib/crm-denials) are
   * hidden too, so the menu never offers a link that bounces. Omit for the
   * old permission-only behaviour.
   */
  role?: string | null
): NavItem[] {
  const hideCompanyWide = isVenueScopedRole(role);
  return items
    .filter((item) =>
      item.permissions.length === 0 ||
      item.permissions.some((p) => userPermissions.includes(p))
    )
    .filter((item) => !item.unlessPermissions?.some((p) => userPermissions.includes(p)))
    .filter((item) => !(hideCompanyWide && !item.children && item.href && isCompanyWidePath(item.href)))
    .map((item) => ({
      ...item,
      children: item.children
        ? filterNavigationByPermissions(item.children, userPermissions, role)
        : undefined,
    }))
    .filter(
      (item) =>
        !item.children || item.children.length > 0
    );
}
