# HR-ops spec audit (go-live, 22 Dec 2026)

Read-only audit of the built code against [SPEC.md](../SPEC.md), with every module switched on.
No code was run except the HR-ops unit tests (`vitest run src/lib/hr-ops`: 17 files, 440 tests, all passed).
No browser, database or type-check was used, so screen layout and mobile use were not checked.

Status key: **DONE** built as the spec says · **PARTIAL** built but something the spec asks for is missing · **MISSING** not built · **WRONG** built differently from the spec · **DEFERRED** left out by a recorded decision (D-number in [DECISIONS.md](../DECISIONS.md)).

## Counts

| Status | Items |
|---|---|
| DONE | 69 |
| PARTIAL | 18 |
| MISSING | 4 |
| WRONG | 0 |
| DEFERRED | 7 |
| **Total** | **98** |

No item was built in a way that contradicts the spec. The gaps are things left unbuilt or half-wired.

## Checklist

### 1. Principles

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 1 | Every piece of work has an owner, deadline and status | 1 | DONE | prisma/schema.prisma:10961 (HrTask); src/actions/hr-ops-task.actions.ts (createHrTask) | |
| 2 | Completion needs evidence | 1, 3.2 | DONE | src/lib/hr-ops/evidence.ts:51 | |
| 3 | The system does the checking; management approves in bulk, verifications come as a daily batch | 1.3 | MISSING | no bulk or batch action anywhere in src/actions/hr-ops-* or the hr-ops pages | One message and one click per submission |
| 4 | Checklist items tick themselves from system data where the data exists | 1.3, 5.1 | PARTIAL | src/lib/hr-ops/checklist.ts:235-323 | Only 4 automatic items (discrepancies, leave, overdue, EOD) |
| 5 | Records cannot be quietly changed; every change audited | 1 | DONE | src/lib/hr-ops/db-guards.ts:43 (guards v9); server/context.ts (writeHrOpsAudit) | |

### 2. Roles, access, notifications

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 6 | Nine HR-ops roles as scoped grants | 2.1 | DONE | src/lib/hr-ops/access.ts; schema HrOpsRoleGrant | |
| 7 | Reporting manager taken from the employee record | 2.1 | DONE | src/lib/hr-ops/server/context.ts | Needs Employee.reportingManagerId filled |
| 8 | First set-up by the Super Admin, then hands off | 2.2, D29 | DONE | access.ts:90; src/actions/hr-ops-admin.actions.ts:97-98 | See gap G2: order matters |
| 9 | Verifier role can be given to management | 2.1, D11 | PARTIAL | src/lib/hr-ops/task-machine.ts:132-142 | Management without the Verifier grant cannot check work; nobody can grant it to themselves |
| 10 | Complaints never shown to the person they are about | 2.3 | DONE | access.ts (canSeeGrievanceRow); D124 | User guide still says S-1 is open (USER_GUIDE_MANAGEMENT.md:107) |
| 11 | POSH complaints only for the committee | 2.3 | DONE | access.ts (canSeePosh) | Committee is empty on day one (open item 4) |
| 12 | Pay figures only for people allowed | 2.3 | DONE | access.ts:254 | |
| 13 | Viewing confidential records is logged | 2.3 | DONE | server/context.ts (logConfidentialView) | |
| 14 | In-app and email messages | 2.4 | DONE | src/lib/hr-ops/server/engine-runner.ts:83 | |
| 15 | Push messages | 2.4 | PARTIAL | engine-runner.ts:83 sends IN_APP and EMAIL only | The app already has push (src/lib/notify.ts:11) |
| 16 | WhatsApp messages | 2.4 | DEFERRED | D33, Q3 | Reasonable: needs an approved template |
| 17 | Messages carry a title and a link, never figures | 2.4 | DONE | src/lib/hr-ops/reports.ts:456; server/report-jobs.ts:12 | |
| 18 | Outside production, messages are logged not sent | 0.3, 2.4 | DONE | src/lib/hr-ops/outbox.ts (decideDelivery) | Live only with NODE_ENV=production, HR_OPS_OUTBOUND_LIVE=1 and the outbound switch |
| 19 | Daily cap per person; critical messages exempt | 2.4 | DONE | outbox.ts | Cap (default 20) has no settings screen |
| 20 | Low-priority messages grouped into one digest | 2.4 | PARTIAL | server/integrity-scan.ts:203-217; engine-runner.ts:234-240 | Overdue digest exists; low integrity flags go out one message each |
| 21 | Failed sends retried, then reported | 2.4 | DONE | engine-runner.ts (drain, backoff 1/5/15/60/240 min) | |
| 22 | Notification links open for the person who gets them | 2.4 | PARTIAL | src/actions/hr-ops-recruitment.actions.ts:718 | "Approval decided" links to /recruitment/candidates/…, which needs CRM recruitment permission |

### 3. Tasks

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 23 | Task fields: code, title, category, priority, assignee, deadline | 3.1 | DONE | schema.prisma:10961 | |
| 24 | Dependency on a person or department | 3.1 | PARTIAL | schema.prisma:10988-10989 | dependsOnEmployeeId and dependsOnDepartmentId are never read or written; only free text |
| 25 | Status flow (open, in progress, submitted, completed, reopened, blocked…) | 3.2 | DONE | src/lib/hr-ops/task-machine.ts | |
| 26 | Submitted work checked by a Verifier | 3.2 | DONE | task-machine.ts:132-142 | |
| 27 | Auto-verify for chosen categories | 3.2 | DONE | hr-ops-task.actions.ts (changeHrTaskStatus) | |
| 28 | Rejection reopens the task with a reason | 3.2 | DONE | task-machine.ts | |
| 29 | Delay explanation (seven questions) | 3.3 | DONE | src/actions/hr-ops-followup.actions.ts (submitDelayExplanation) | |
| 30 | Extension requests decided by management | 3.3 | DONE | hr-ops-task.actions.ts | |
| 31 | Reassignment keeps history and tells both people | 3.3 | DONE | hr-ops-task.actions.ts:620-651 | |
| 32 | Likely-duplicate warning | 3.1 | DONE | src/lib/hr-ops/duplicates.ts:46 | |
| 33 | Time waiting on an outside party, confirmed by management, is excluded | 3.2, 8.3, AC 12 | MISSING | schema.prisma:11077 (HrTaskExclusion) never created; hr-ops-task.actions.ts:206 loads exclusions but does not return them | Nobody can confirm a dependency |
| 34 | Recurring tasks | 3.1, D25 | DONE | server/tick.ts | |
| 35 | List, board, calendar views | 3.4 | DONE | tasks/_components/hr-tasks-views.tsx | |
| 36 | Gantt view | 3.4 | DEFERRED | D25 (timeline instead) | Reasonable |
| 37 | Advanced search and saved filters | 3.4 | PARTIAL | hr-tasks-views.tsx:60-110; hr-ops-task.actions.ts:142-188 | Search, status, overdue, mine only. No priority, category, company or date filter; no saved filters |
| 38 | Leave moves urgent tasks and pauses escalation | 3.3 | DONE | src/lib/hr-ops/engine.ts | |

### 4. Rules, escalation, approvals

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 39 | Default reminder and escalation rules | 4.1 | DONE | engine.ts:46-58 | |
| 40 | Rules editable by management | 4.1 | DONE | hr-ops-followup.actions.ts (getHrOpsRules, saveHrOpsRule) | |
| 41 | Escalation: manager, then management, then CEO | 4.2 | PARTIAL | engine-runner.ts:196 | With no manager login, the first level goes to Management holders only; with only a CEO grant it reaches nobody until the CEO level |
| 42 | One approval centre for everything waiting | 4.3 | PARTIAL | hr-ops-followup.actions.ts:112-144; app/(dashboard)/hr-ops/approvals/page.tsx | Only extensions and submitted tasks, plus a recruitment count and leave link. Not checklist checks, integrity reviews, disputes, record confirmations (D121), hire reviews |
| 43 | Approval time limit configurable | 4.3 | PARTIAL | server/settings.ts (approval.dueHours) | Seeded at 24 h; no screen to change it |
| 44 | Working calendars by company and team | 4.4 | PARTIAL | server/calendars.ts:30,39 | Per-person membership or one global default; calendar company and team fields ignored |
| 45 | Holidays and weekly off respected | 4.4 | DONE | server/calendars.ts | |

### 5. Checklists

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 46 | Standard items: 15 daily, 13 weekly, 14 monthly, 8 scorecard, 2 suggested | 5.1 | DONE | checklist.ts:235-323 | Counts match |
| 47 | Items done automatically from data | 5.1 | PARTIAL | checklist.ts:235-313 | KRA, bench, exit interviews, personnel file, complaints stay manual though the data exists |
| 48 | Owner is the HR Head | 5.2, D37 | DONE | server/checklists.ts:35 | HR Head must have an employee record linked to their login |
| 49 | Items checked by a Verifier | 5.2 | DONE | dashboards.ts:2119 | Not in the approval centre |
| 50 | Missed items recorded | 5.2 | DONE | dashboards.ts:989 | |
| 51 | Reminders per item | 5.2 | DEFERRED | D46 | Reasonable: daily digest covers it |
| 52 | Templates editable and versioned | 5.3 | DONE | server/checklists.ts:43 (itemVersion) | |

### 6. Recruitment and quality of hire

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 53 | Sixteen stages | 6.1 | DONE | src/lib/hr-ops/recruitment.ts:23 | |
| 54 | Skipping a required stage needs approval | 6.1 | DONE | schema.prisma:11751 (RecApproval) | |
| 55 | Approved requisition before an offer | 6.2, D73 | DONE | recruitment.ts:689 | Existing openings need a requisition first (Q27) |
| 56 | Offer needs selection reason and approvals | 6.3 | DONE | recruitment.ts:689 | |
| 57 | Role-specific assessments | 6.3 | PARTIAL | recruitment.ts:29; schema.prisma:5433 | A stage and a date only; no assessment per role |
| 58 | Scorecard per interviewer | 6.3 | DONE | schema.prisma:11731 | |
| 59 | Conflict-of-interest check | 6.3 | DONE | server/recruitment.ts:166 | |
| 60 | Candidate matched to existing staff (phone, email) | 6.3 | DONE | recruitment.ts:698,718 | |
| 61 | Address match | 6.3 | DEFERRED | D61, Q21 | Reasonable: addresses are free text |
| 62 | Delay and inactivity flags, escalated | 6.2 | DONE | server/recruitment.ts:715-735 | |
| 63 | Turnaround by band | 6.2 | DONE | recruitment.ts:227-231; server/recruitment.ts:94 | Seeded automatically |
| 64 | Cost per hire | 6.2 | DONE | dashboards.ts:1238 | Costs typed in by HR |
| 65 | Reviews at day 7, 15, 30, 60, 90, 180 | 6.4 | DONE | src/lib/hr-ops/quality-of-hire.ts:21 | |
| 66 | Short form early, full form later | 6.4 | DONE | quality-of-hire.ts:134-155 | |
| 67 | Attendance and retention from system data | 6.4 | DONE | quality-of-hire.ts:6,134 | |
| 68 | New employee's own feedback | 6.4 | DONE | quality-of-hire.ts:165-167; server/hire-reviews.ts:156 | |
| 69 | Analysis by recruiter, department, source, role, with a minimum sample | 6.4 | DONE | quality-of-hire.ts:342-456 | |
| 70 | Review reminders and escalation | 6.4 | DONE | server/hire-reviews.ts:111-136 | |

### 7. End-of-day report

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 71 | Filled from tasks, checklists, recruitment, approvals | 7 | DONE | server/eod-data.ts:23-39 | |
| 72 | Reminder 18:30, due 19:00, summary 19:30 | 7 | DONE | src/lib/hr-ops/eod.ts:18 | |
| 73 | Missed report escalated | 7 | DONE | server/eod-runner.ts:45 | |
| 74 | Overdue tasks show their delay reason | 7 | DONE | eod-data.ts:39 | |
| 75 | Who must file it (default HR Head and HR Executive) | 7, D44 | DONE | D44 | |

### 8. Scorecard

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 76 | KPIs, weights, versions | 8.1 | DONE | scorecard.ts:334; server/scorecard-jobs.ts:54 | |
| 77 | Gates, bands, rating | 8.2 | DONE | scorecard.ts:1194-1246 | |
| 78 | "Insufficient data" instead of a fake score | 8.2 | DONE | scorecard.ts:1246 | |
| 79 | Own trend per indicator | 8.2 | MISSING | scorecard.ts:1412 (trendOf is never called) | |
| 80 | Weekly score beside monthly | 8.4 | MISSING | no weekly scorecard anywhere | |
| 81 | Leave and confirmed dependencies excluded | 8.3 | PARTIAL | server/scorecard-data.ts:424 | Leave works; dependencies cannot be confirmed (item 33) |
| 82 | Statutory filings measured against the statutory calendar | 8.1 KPI 6 | PARTIAL | src/actions/hr-ops-records.actions.ts:191 | Filings typed in one by one; no calendar generates what is due. Missing rows move the points elsewhere |
| 83 | Personnel file complete within 7 days | 8.1 KPI 8 | PARTIAL | server/scorecard-data.ts:424-446 | No data unless mandatory document types are set up |
| 84 | KRA scored by the 5th | 8.1 KPI 9 | DONE | server/scorecard-data.ts (peopleFacts) | |
| 85 | Payroll on time and corrections | 8.1 KPI 7 | DONE | server/scorecard-data.ts:385-398 | Corrections are self-reported |
| 86 | Disputes and explanations decided by management | 8.4 | DONE | src/actions/hr-ops-scorecard.actions.ts:6,75 | Not in the approval centre |
| 87 | Shadow months until a live month is set | 8, D97 | DEFERRED | D97 | Reasonable, but nothing is ever rated until management sets scorecard.firstLivePeriod |

### 9. Integrity

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 88 | Detectors (duplicates, bulk updates, repeated extensions and reopens, stuck hiring, EOD mismatch, edits to closed records, undeclared links) | 9 | DONE | src/lib/hr-ops/integrity.ts:133-522 | 8 detectors |
| 89 | Only confirmed flags change a score; nobody reviews a flag about themselves | 9 | DONE | access.ts (integrityAccess) | |

### 10. Dashboards

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 90 | HR dashboard figures (tasks, checklists, hiring, EOD, people) | 10.1 | DONE | src/lib/hr-ops/dashboards.ts:782-1442 | |
| 91 | Attention panel with its rules | 10.3 | DONE | dashboards.ts:1811-1838 | Management only (D147) |
| 92 | Escalate and reassign a complaint from the panel | 10.3 | DEFERRED | D184, Q48 | Spec gap, not a real choice; user must open the record |
| 93 | POSH committee sees POSH items in the panel | 10.3 | PARTIAL | SECURITY_REVIEW.md S-8 | |
| 94 | Each person's own view; My Work counts | 10.2 | PARTIAL | src/config/navigation.ts:479 | My Work has no count for reviews due or flags |

### 11. Reports

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 95 | Eleven reports with comparison to the previous period | 11 | DONE | reports.ts:36,401,433 | |
| 96 | Excel and PDF export | 11 | DEFERRED | D153 (CSV and print) | Reasonable |
| 97 | Scheduled reports | 11 | DONE | server/report-jobs.ts:137,248 | Delivered in-app only (D166, also DEFERRED in spirit) |

### 12–13. Usability, switches, settings

| # | Item | Spec | Status | Evidence | Note |
|---|---|---|---|---|---|
| 98 | Modules behind switches, off by default; tick every 5 minutes | 0.3, 13 | DONE | server/flags.ts; server/tick.ts; app/api/cron/fast/route.ts:178 | Whether the server cron calls /api/cron/fast every 5 minutes is unconfirmed (Q11) |

Also checked and left out of the counts:

- **Settings screens.** These settings work but can only be changed in the database: `approval.dueHours`, `delivery.maxAttempts`, `delivery.dailyCap`, `qoh.feedbackMilestones`. They are covered under items 19 and 43.
- **Retention policy.** The table exists but no code uses it (open item 5, D24). This is reasonable.
- **Menu.** Every menu entry needs CRM `hr:read` (navigation.ts:442-455). Reporting managers, interviewers and new employees reach reviews and "my part" only through message links.
- **Loading and error states.** The shared `(dashboard)/loading.tsx` and `error.tsx` cover them.
- **Mobile layout and "two taps".** Not checked, because no browser was allowed.

## Gaps that matter (most serious first)

1. **G1. Outside-party waiting time can't be excluded.** Spec 3.2, 8.3, AC 12. No action creates `HrTaskExclusion` (schema.prisma:11077), and `getHrTask` drops the exclusions (hr-ops-task.actions.ts:206). HR is scored late for time spent waiting on a vendor or an authority, and nobody can fix it. **Fix:** add `confirmExternalDependency(taskId, from, reason)` and `endExclusion` for Management, show them on the task page, and read the rows in the scorecard loader.
2. **G2. Verifier set-up trap.** If the MD is the Super Admin and gives himself CEO first, the set-up window closes (access.ts:90, context.ts:38-45). He then can't give himself Verifier, because self-grants are refused (hr-ops-admin.actions.ts:97-98). Only Verifier holders can check submitted work (task-machine.ts:132-142). Submitted tasks then wait under "No verifier assigned". The user guide is wrong here: it says management can check them until a Verifier is named (USER_GUIDE_MANAGEMENT.md:21). **Fix today:** follow the order in Day-one setup below. **Code fix:** let CEO and Management verify, or allow a self-grant of Verifier only.
3. **G3. The approval centre is not one place.** Spec 4.3. hr-ops-followup.actions.ts:112-144 lists only extensions and submitted tasks. These are missing: checklist checks, integrity reviews, score disputes, record confirmations, hire reviews and recruitment items (only a count). **Fix:** add each queue to `getApprovalCentre`, read from the same sources the attention panel uses (dashboards.ts:2119).
4. **G4. No bulk approval or daily verification batch.** Spec 1.3. Every submission is its own message and click. **Fix:** add select-all approve on /hr-ops/approvals, and group verification messages into one daily digest.
5. **G5. Statutory filings have no calendar.** KPI 6, records.actions.ts:191. If HR doesn't add a filing, it isn't counted late. Its points go to other KPIs, which rewards leaving it out. **Fix:** generate the monthly PF/ESI/PT/TDS due rows for each company, and treat a missing filing as missed, not as no data.
6. **G6. Escalation can reach nobody.** engine-runner.ts:196. The manager level falls back to Management holders only. With only a CEO grant and no reporting manager login, the first level is silent. **Fix:** fall back to CEO when there are no Management holders. Fill `reportingManagerId` for HR staff.
7. **G7. Few checklist items tick themselves.** checklist.ts:235-313. Only 4 items are automatic, though KRA, bench, exit-interview, personnel-file and complaint data exist. HR ticks them by hand, and the spec's "system checks" promise is weaker than it reads. **Fix:** add AUTO rules that read the same facts the scorecard loader already reads.
8. **G8. Push messages are not sent.** engine-runner.ts:83 uses IN_APP and EMAIL only, though `sendPushToUser` exists (notify.ts:11). **Fix:** add a PUSH channel that goes through the same sandbox and cap.
9. **G9. A notification link people may not be able to open.** hr-ops-recruitment.actions.ts:718: "Approval decided" goes to /recruitment/candidates/…, which needs CRM recruitment permission. **Fix:** link to /hr-ops/recruitment/{requisitionId}.
10. **G10. Indicator trend and weekly score missing.** scorecard.ts:1412 (`trendOf` is never called). Spec 8.2 and 8.4. **Fix:** call `trendOf` on the scorecard page, and add a weekly snapshot or drop the weekly line from the spec.
11. **G11. Task search is thin.** hr-tasks-views.tsx:60-110. There are no priority, category, company or date filters, no saved filters, and the dependency person and department fields go unused (schema.prisma:10988-10989). **Fix:** add filters to `listHrTasks` and a saved-filter setting per user.
12. **G12. Settings with no screen.** Approval due hours, delivery cap and attempts can only be changed in SQL (server/settings.ts). **Fix:** add them to /hr-ops/settings.
13. **G13. Calendars per company and team not applied.** calendars.ts:30,39. Each person must be added to a calendar by hand, or the one global default applies. **Fix:** use `legalEntityId` and `teamKey` defaults before the global one.
14. **G14. Low-priority digest not real.** integrity-scan.ts:203-217 sends each low flag as its own message. **Fix:** collect them into the existing daily digest.
15. **G15. Complaint gaps.** Only CEO, Management and HR Head can record complaints. There is no employee intake and no handler routing. The panel has no escalate or reassign (D184). The POSH committee can't see POSH items in the panel (S-8). **Fix:** add a complaint intake at /hr-ops/me and an escalate/reassign action, and show POSH items to the committee.
16. **G16. Outdated documents.** USER_GUIDE_MANAGEMENT.md:21 (verifier) and :107 (S-1 open, though fixed in D124), and COMPLETION_REPORT_DRAFT.md (S-1 open). **Fix:** correct them before staff read them.
17. **G17. Personnel-file KPI empty without document types.** scorecard-data.ts:426. **Fix:** list mandatory document types in the setup steps, or seed them with the defaults.

## Day-one setup (in this order)

"UI" means a screen exists. "No UI" means it needs SQL, a server change, or an owner action.

1. **Confirm the cron.** The server must call `/api/cron/fast` every 5 minutes (Q11, app/api/cron/fast/route.ts:178). If it doesn't, no reminder, escalation, checklist, EOD or report runs. *No UI* (server crontab or GitHub workflow).
2. **Check employee records.** Each HR person, manager and MD needs an Employee record linked to their login, with `reportingManagerId` filled. Escalations, checklists (owner = HR Head with an employee record), EOD, reviews and the scorecard depend on this. *UI*, in the existing People module, not HR-ops.
3. **CRM permission.** Give `hr:read` to everyone who needs the HR-ops menu. *UI* (roles). Others reach pages only through links.
4. **Roles, by the Super Admin, while set-up is open** (/hr-ops/settings). *UI*. Grant everything to other people first, including **Verifier** for the MD and a second Management holder. Give the MD's unscoped **CEO** grant **last**, because the window closes after it and nobody can grant themselves a role (G2).
5. **Remaining roles, by the MD or Management.** HR Head (the HR Manager), HR Executive and Recruiter, Department Heads with their department, Auditor. Leave the POSH Committee until members are named. *UI*.
6. **Add defaults** (/hr-ops/settings). This adds task types, HR calendar (10:00–19:00, Sunday off), Sales calendar (10:30–19:30, Tuesday off), approval time 24 h, and all 50 checklist items switched on. *UI*.
7. **Trim checklists** at /hr-ops/checklists/templates. Every item is on, and most are manual. *UI*.
8. **Calendar membership.** Add Sales or other staff to their calendar one by one, since company and team defaults are not applied. Add holidays. *UI*.
9. **Auto-verify categories** for low-risk task types. *UI*.
10. **Recruitment.** Band turnaround policies are added automatically; review them at /hr-ops/recruitment/settings. Raise and approve a requisition for every open job, or offers are refused (Q27). Hire or close offers already accepted before switching recruitment on (Q28). Enter recruitment costs. *UI*.
11. **Scorecard.** Set `scorecard.firstLivePeriod`, or every month stays a shadow month. Set up mandatory document types, or KPI 8 has no data. Add each month's statutory filings by hand, or KPI 6 has no data (G5). *UI*.
12. **Reports.** Default schedules are created on the first report tick or admin visit. They are delivered in-app only. *Automatic*.
13. **Real email.** Set `HR_OPS_OUTBOUND_LIVE=1` in the production `.env` and reload, and switch on the `outbound` module. Until then email is logged only. *No UI*: owner and deploy.
14. **Only in SQL:** approval time limit, delivery cap and attempts, retention policy, and confirming an outside-party dependency (not possible at all, G1). *No UI*.

**Empty on day one, and why:**

- Scorecard: shadow only, and no statutory, personnel-file or trend data.
- Quality-of-hire analysis: under the minimum sample of hires at day 90.
- Recruitment dashboard: no requisitions yet.
- Reports: no history to compare with.
- Attention panel: only fills as items fall overdue.

Users are told about shadow months and "insufficient data" on screen (reports.ts:738). Nothing on screen explains the missing statutory rows or the Verifier order.
