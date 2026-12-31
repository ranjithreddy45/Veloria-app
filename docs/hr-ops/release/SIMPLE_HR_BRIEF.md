# Simple HR (release 2): the brief every page follows

Owner, 22 Dec 2026: "HR accountability is difficult for HR to adopt. Simplify to the maximum extent so it is very easy to use and understand. The UI and UX has to be extremely good."

Owner decisions, the same day:
- HR staff get **one Today page**: a single to-do list with one button per row. Numbers, reports and scores sit one click away under "Team numbers".
- **The menu shrinks to four entries:** Today, Tasks, Hiring, Numbers, plus Settings for admins.
- **Screenshots first.** Before/after screenshots of each role's page go to the owner before anything is live.
- **One switch.** The new home, inbox and menu sit behind the HR-ops switch `simple_home` (`HR_OPS_FLAGS.simple_home`, off by default). Turning it off restores release 1 at once.
- **Plain words and page clean-ups** (below) ship directly, whatever the switch says.

Background: `UX_REDESIGN_PROPOSAL.md` (the analysis), `JOURNEY_AUDIT.md`, `SPEC_AUDIT.md`.

## 1. Rules for every screen

1. **The first thing on a page is what this person must do now.** Filters, tables, definitions and history go below, or behind "More", "Details" or "Show filters".
2. **One primary button per row and per page.** It is a verb: "Mark done", "Explain delay", "Check it", "Write report", "Approve".
3. **Plain words** from the glossary in section 3. No codes or jargon in headings or buttons. Spec terms ("KPI 12", "D-number", "shadow month", "point in time") never appear on screen.
4. **Every row reads as one sentence**, for example "PF return for November — 3 days late". Then a small tag (priority or status, with at most 2 tags), then the button.
5. **Say what happens next and who it waits on**, on every task and request: "Waiting for Management to check it since 21 Dec."
6. **Empty states are good news or a next step.** Good news: "All done for today 🎉". A next step: "No hiring requests yet. [Raise a request]". Never a bare "No data".
7. **Zeros and "No data" stay quiet.** A tile with no data shows "—" with one line saying why ("Starts after the first month"). It never shows a big "No data".
8. **At most 4 big numbers on a page**, each tappable, each with a one-line meaning ("Overdue: past the deadline and not done").
9. **Phone first.** Everything works at 390 px wide. Rows stack and buttons are full width on phones.
10. **Keep the live look.** Use the existing parts (`PageHeader`, `StatTile`, `EmptyState`, `StatusPill`, `QuickActions`, `Card`, the module chip from `src/config/modules.ts`) and the vibrant v2 style. The owner rejected a calm/minimal restyle. No new fonts, colours or libraries, and no app-wide CSS changes.
11. **Never widen access.** Pages and actions keep calling the existing access checks (`access.ts`, `task-verifier.ts`, `grievance-access.ts`, the recruitment access functions). Hiding is not a check. Showing something that will refuse is a bug.
12. **No schema changes** in this release. Do not add a route `loading.tsx` (Next 16.1.6 prefetch race). Do not "fix" `cn()`/tailwind-merge type-scale behaviour.

## 2. The shape

| Door (menu) | Who sees it | What it opens |
|---|---|---|
| **Today** | everyone with any HR-ops part | `/hr-ops/today`: for HR staff, "Do today" (my overdue and due-today tasks, today's checklist, the daily report, hiring steps due, things to check). For management, "To decide" first. For anyone else, my tasks and my part in hiring |
| **Tasks** | HR roles, Verifier, Management, Auditor | `/hr-ops/tasks` |
| **Hiring** | HR roles, Recruiter, Department Head, Management, Auditor, and anyone with a part in hiring | `/hr-ops/recruitment` (hiring requests), with "My part" as a tab |
| **Numbers** | dashboard readers | `/hr-ops` dashboard; reports, scorecard, attention, recruitment numbers and records as tabs or "More" |
| **Settings** | unscoped CEO/Management (bootstrap: Super Admin) | `/hr-ops/settings` |

- **To decide** (`/hr-ops/decide`) is one list of everything waiting on me, with one count. It is reached from Today and from the bell. `/hr-ops/approvals` redirects there when `simple_home` is on.
- Checklists, the daily report, reviews, integrity, records and approvals keep their URLs. They are reached from Today rows, tabs and "More", not from the menu.

## 3. Glossary (old → new)

| Today on screen | Say instead |
|---|---|
| HR accountability (menu group) | HR |
| HR dashboard | Team numbers |
| End-of-day report / EOD | Daily report |
| HR checklists / checklist items | Daily checks (weekly checks, monthly checks) |
| Submit for verification | Send for checking |
| Verify / Verification / Awaiting verification | Check / Checking / Waiting to be checked |
| Verifier | Checker (the role name in Settings stays "Verifier (checker)") |
| Send back / Rejected | Send back with a note / Sent back |
| Requisition / Recruitment accountability | Hiring request / Hiring |
| My part in hiring | My hiring tasks |
| Management attention / Attention required | Needs your attention |
| Integrity review / Integrity flags | Things to double-check |
| HR scorecard / KPI | Monthly score / measure |
| Delay explanation | Reason for delay |
| Extension request | Ask for more time |
| Acknowledge | Got it |
| Escalation | Sent up to (manager / management) |
| Point in time / Previous period | Right now / Last month (or last week) |
| Shadow month | Trial month (not counted yet) |
| CRM compliance | Updates on time |
| HR records | HR registers |
| Approval centre / HR approvals | To decide |
| Blocked by dependencies | Stuck: waiting on someone |
| No data | — (with one line why) |

Keep stored values, enum codes, audit actions and URLs unchanged. Only words on screen change: labels in `src/lib/hr-ops/labels.ts` and page copy. Notification titles for **new** messages may use the new words. Old messages stay as they were.
