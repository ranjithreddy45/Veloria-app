# HR Accountability, Performance & Task Management: Build Spec

Owner: Managing Director, PropertyPlush Group
Target: the existing in-house CRM (repo `ranjithreddy45/Veloria-app`, live at app.theveloriagrand.com)
Save this file in the repo as `docs/hr-ops/SPEC.md`. It is the source of truth for the build.

---

## 0. How to work on this

### 0.1 Goal

HR runs on defined processes, measurable responsibilities and automatic follow-up, so the founder does not have to chase. Four tests decide whether the build succeeded:

1. No assigned task can be forgotten: every open task is followed up until it is verified or formally closed.
2. No delay goes unexplained: every overdue task carries a written reason.
3. No reported number is unverifiable: every metric opens the records behind it.
4. Management can read the state of HR in 30 seconds and manage by exception.

### 0.2 Working rules

- **Inspect before building.** Finish Phase 0 before writing feature code. Reuse and extend what exists. Never create a second employee table, task system, notification service or permission layer beside an existing one.
- **Keep going.** Do not stop after the plan. Move from phase to phase without waiting, except at the stop points in 0.3.
- **One phase at a time.** Finish, test and commit a phase before starting the next. Work on a feature branch, never on `main`.
- **Keep state on disk.** Maintain `docs/hr-ops/PROGRESS.md` (phase status, what is done, what is next, how to run the tests) and `docs/hr-ops/DECISIONS.md` (each decision, why, date). Update both before ending a session. A new session must be able to resume from these files alone.
- **Use subagents** for independent work: parallel read-only audits in Phase 0, and a separate reviewer at the end of each phase that checks the work against this spec without having written it.
- **Follow the codebase.** Use its existing framework, conventions, components and design system. Add a dependency only when nothing in the repo does the job, and log it in DECISIONS.md.
- **Finish what you start.** No placeholder buttons, hard-coded metrics, mock data in live screens or silent TODOs. If something cannot be completed, say so in PROGRESS.md.
- **Challenge this spec.** If a requirement is weak, contradictory or conflicts with the code, record it in DECISIONS.md with your recommendation. Take the safer reversible option and continue.
- **Add a short pointer to `CLAUDE.md`** (create it if missing, never overwrite it): link this spec, the progress file, the test commands and the safety rules in 0.3.

### 0.3 Safety rules and stop points

`main` deploys to production on a cPanel VPS. Treat it accordingly.

**Stop and ask the owner before:**
- merging to `main`, deploying, or running any migration on the production database
- sending any real email, WhatsApp or push message
- deleting or overwriting existing data, or a migration that cannot be rolled back
- merging or restructuring existing employee or user tables

**Always:**
- Check where you are running first. If this is the production server, work in a separate clone with a separate database, and never point it at production.
- Develop against synthetic data. Do not copy real salaries, grievances or candidate details into fixtures, logs, test output or commits.
- Default all outbound channels to a sandbox mode that logs instead of sends, in every environment except production.
- Make migrations additive and reversible. Rehearse up and down on a copy with the production schema.
- Put new modules behind feature flags, off by default.

---

## 1. Context

### 1.1 Known facts (verify in the code)

| Topic | Fact |
|---|---|
| Hosting | cPanel VPS; production deploys only from `main` |
| WhatsApp | AiSensy is the current provider; Weflux is kept as rollback |
| Timezone | Asia/Kolkata for all deadlines, schedules and reports |
| HR structure | One HR Manager covers Veloria Grand (BillionEvents Hospitality), Nestive Rental Services and Nextura Ventures, and reports directly to the Managing Director |
| DigiMark Agency | Has its own HR Manager. Out of the first rollout, but it must be possible to add it by configuration |
| Weekly offs | Differ by team (the Veloria sales team is off on Tuesdays), so calendars are per team, not global |
| Earlier specs | A People/HR module and a standalone Finance module with its own employee table were specified earlier. Either may be partly built. Check, and report any duplicate employee records |

### 1.2 Problems being solved

- Management cannot see what HR does each day, or how many tasks are assigned, done, late or pending.
- Tasks are missed, delayed or forgotten, and ownership is unclear. Management follows up by hand.
- The CRM is not updated consistently, and reported work cannot be verified.
- Recruitment runs late, new-hire quality is uneven, and hiring has no conflict-of-interest control.
- There are no daily, weekly or monthly checklists.

### 1.3 Design constraints that follow

- **One person carries most of this.** Every screen must reduce typing. If the system can detect that work was done, it ticks the item itself.
- **Escalation levels can resolve to the same person.** The HR Manager's reporting manager is also the CEO. Resolve recipients first, remove duplicates and send one message at the highest level reached.
- **Management is accountable too.** Approvals, interview feedback and salary decisions get their own clock, reminders and overdue flags. Delay caused by a pending approver is attributed to the approver, not to HR.
- **The Managing Director is the only verifier for now.** Keep that load small: auto-verify whatever system data proves, allow bulk approval of low-risk items, group non-urgent verifications into one daily batch, and send reminders to the MD like any other owner. Verifier is a configurable role, so it can be delegated later or while the MD is away without a code change.
- **Roles, not names.** No employee name is hard-coded anywhere.

---

## 2. Foundations

### 2.1 Roles and access

Roles: CEO/Founder, Management, HR Head, HR Executive, Recruiter, Department Head, Reporting Manager, Employee, Auditor (read-only). One person may hold several. Access is also scoped by company, department and location.

- Enforce permissions on the server for every endpoint, export, report and notification link. Hiding a button is not access control.
- Salaries, grievances, candidate data, performance records and employee documents each need their own permission.
- **Sexual harassment (POSH) complaints are a separate restricted type,** visible only to designated Internal Committee members. Dashboards show no detail of them to anyone else.
- **A grievance about HR or a manager is never routed to that person** and is not visible to them.
- Log every view and export of confidential records.
- Make retention periods configurable per record type. Do not auto-delete anything until the owner approves the periods.

### 2.2 Business calendar

Configurable per company and team: working hours, weekly offs, holidays. HR works 10:00 to 19:00, Monday to Saturday, with Sunday off. Personal approved leave comes from the existing leave data. All "working hour" and "working day" calculations use one shared, unit-tested service.

### 2.3 Audit log

- Append-only. Record who, what field, old value, new value, when, and from where (UI, API, system job).
- Block update and delete at database level, not only in application code.
- Timestamps are set by the server. No user can enter or edit a completion time.
- A correction is a new entry with a reason and an authorised approver. The original stays visible.

### 2.4 Notifications

- Channels: in-app, email, WhatsApp, and mobile push if the app supports it. Use existing integrations.
- Every notification is a stored record with status: queued, sent, delivered if known, failed. Retry failures with back-off, up to a configurable limit, then flag them to an admin.
- Give each notification a unique key (record + rule + occurrence + recipient + channel) so a job that runs twice cannot send twice.
- Hold non-urgent messages outside working hours. Batch low-priority items into one digest. Cap messages per person per day, with critical escalations exempt.
- Messages carry a title and a link. Never put salary, grievance, candidate or performance details in the message body.
- WhatsApp messages started by the business need pre-approved templates. List the templates needed, with draft wording, for the owner to submit.
- Provide a notification centre with read/unread state and preferences. Users cannot switch off escalations.

---

## 3. Task management

### 3.1 Fields

Unique ID, title, description, category, company, department, location, assigned by, assigned to, assigned at, priority (Critical, High, Medium, Low), original due date-time, current due date-time, extension count, estimated effort, status, latest update, evidence and attachments, evidence-required flag, dependencies (including the person or department responsible), delay reason, actual completion date-time, verification status, verified by, management comments, full activity history.

### 3.2 Statuses and transitions

| From | To | Who |
|---|---|---|
| Assigned | Acknowledged | Assignee |
| Acknowledged | In Progress | Assignee |
| In Progress | Awaiting Information, Blocked | Assignee, naming who or what is awaited |
| Awaiting Information, Blocked | In Progress | Assignee |
| In Progress | Submitted for Verification | Assignee, with evidence if required |
| Submitted for Verification | Completed | Verifier |
| Submitted for Verification | Reopened | Verifier, reason mandatory |
| Reopened | In Progress | Assignee |
| Completed | Reopened | Management, reason mandatory |
| Any open status | Cancelled | Assigner or management, reason mandatory |

- **Overdue is calculated, never a status:** the task is open, not submitted, and now is past the current due date-time.
- Submitting stops the assignee's clock and starts the verifier's. If the verifier rejects, the submission does not count as on time.
- Blocked and Awaiting Information do not stop the clock by themselves. Time is excluded only when management confirms an external dependency.
- The verifier can never be the assignee.
- The default verifier is the Managing Director. A verification still pending after its due time never counts against HR.
- Low-risk categories may be set to auto-verify. Management controls this list.

### 3.3 Controls

- HR cannot delete a task, change a deadline directly, or remove history. There is no hard delete.
- A new deadline is a request with a reason. The current due date changes only on approval. The original deadline, every past explanation and the extension count stay visible on the task.
- Management can approve, reject, reopen and reassign. Reassignment keeps the history.
- Warn about likely duplicates (same assignee, similar title, overlapping dates) when a task is created.

### 3.4 Views

List, Kanban, calendar and timeline. Quick assign, one-click progress update, advanced search, saved filters, and recurring tasks.

---

## 4. Reminders, escalation and delay explanations

### 4.1 Default rules (all editable by management in the UI)

| Trigger | Action |
|---|---|
| Task assigned | Notify the assignee immediately |
| Not acknowledged within 2 working hours | Remind the assignee |
| 24 hours before deadline | Upcoming-deadline reminder |
| 2 hours before deadline | Priority reminder |
| Deadline crossed | Overdue notification |
| 2 working hours overdue | Require a delay explanation |
| 1 working day overdue | Escalate to reporting manager |
| 2 working days overdue | Escalate to management |
| 3 working days overdue | Critical escalation to CEO |
| Until resolved | One daily follow-up inside the overdue summary |

- If a pre-deadline reminder falls outside working hours, send it in the last working window before the deadline. If the task was created after that point, skip it.
- Reminders pause while the assignee is on approved leave. Open High and Critical tasks go to the manager for reassignment instead.
- Completed, cancelled and submitted tasks send no further reminders to the assignee.
- Rule changes apply from then on and are audited.

### 4.2 Delay explanation form

Required once a task passes the threshold above:

1. Why was the task not completed?
2. What has been completed so far?
3. What is preventing completion?
4. Is another person or department responsible? Who?
5. What has been done to resolve it?
6. When will it be completed?
7. Is management intervention required?

Until it is submitted, the assignee sees a persistent prompt and cannot make other status changes on that task. They can still work in the rest of the CRM. A new date in question 6 creates an extension request; it does not change the deadline.

### 4.3 Approval centre

One queue for everything awaiting a decision: verifications, deadline extensions, requisitions, offers, conflict-of-interest reviews and corrections. Every item shows how long it has waited, has a configurable due time (default 24 hours) and escalates like any other task.

---

## 5. Recurring checklists

### 5.1 Behaviour

- Management creates and edits templates in the UI: items, frequency, owner role, deadline, completion criteria, verification method, evidence rule, active or inactive. No developer needed.
- Every item must have an owner, a deadline, completion criteria and a verification mechanism.
- Generation is idempotent: a unique constraint on template item + owner + company + period, so a repeated job never duplicates.
- Daily items are generated only on the owner's working days.
- **Auto-complete wherever the data proves it.** Example: "Review leave applications" completes when no application is pending beyond its limit. Mark auto-completed items as such.
- An incomplete item stays visible as "Missed" after its period ends, counts in the metrics and can be closed late but never as on time.
- Missed daily items are explained together, one short reason per day, not through the seven-question form. That form is for assigned tasks.

### 5.2 Seed templates

**Daily:** review attendance; review late arrivals and unauthorised absences; follow up attendance discrepancies; review leave applications; review pending recruitment requirements; source and shortlist candidates; conduct or coordinate interviews; follow up shortlisted candidates; follow up upcoming joiners; review grievances; follow up onboarding documents; review pending exits and handovers; update CRM records; review overdue responsibilities; submit the end-of-day report.

**Weekly:** department-wise manpower requirements; recruitment pipeline; pending hiring requirements; interview and offer conversion; new-employee performance follow-up; probation review; attendance analysis; grievance review; pending documentation; department-head feedback; attrition and retention; HR compliance; weekly management report.

**Monthly:** payroll preparation and verification; attendance reconciliation; leave balance reconciliation; statutory compliance tracking; performance reviews; probation confirmations; onboarding and exit analysis; recruitment cost analysis; attrition analysis; department-wise manpower cost; engagement activities; policy compliance; monthly HR performance report; recruitment and manpower planning.

**Additional items the scorecard depends on (seed as active):** complete personnel file for every joiner within 7 days; standby bench of 3 pre-screened candidates per repeat role; statutory due-date calendar (PF, ESI, Professional Tax, Labour Welfare Fund, Shops & Establishments) with proof of filing; payroll inputs submitted by cut-off; scored monthly KRA collected for every employee by the 5th; exit interview for every resignation; weekly hiring tracker by Monday 10:00; monthly HR report by the 5th.

**Suggested additions (seed as inactive for the owner to switch on):** weekly check-in with every candidate who has accepted an offer; full-and-final settlement and asset recovery for exits.

---

## 6. Recruitment

### 6.1 Two linked pipelines

The brief listed 20 stages in one line. Some belong to the position and some to the candidate, so model them separately and link them.

**Position (requisition):** Manpower requirement raised → Management approval → Job description finalised → Job published → Candidate sourcing → Filled, On hold or Cancelled.

**Candidate (application):** Sourced → Resume screening → HR screening → Interview scheduled → Interview completed → Assessment completed → Reference verification → Shortlisted → Salary negotiation → Offer released → Offer accepted → Joining confirmed → Joined → Onboarding completed → Probation review → Confirmation.

Candidate exits, each with a mandatory reason: Rejected, Withdrawn, Interview no-show, Offer declined, Failed to join. Stages can be made optional by role band. Skipping a mandatory stage needs approval.

### 6.2 Hiring deadlines

Every requisition needs an approved deadline and an assigned owner. The clock starts on approval. Seed these defaults from the HR Manager's charter, in calendar days, editable by band, urgency and complexity:

| Band | Examples | First shortlist | Offer accepted | Joined |
|---|---|---|---|---|
| A Frontline | Housekeeping, stewards, venue staff | 2 | 5 | 7 |
| B Executive | Sales executives, telecallers, coordinators | 4 | 12 | 21 |
| C Manager | Venue and cluster managers, team leads | 7 | 25 | 45 |
| D Head | Sales, Business Development, Operations heads | 10 | 40 | 75 |
| New venue launch | Relationship Manager for a newly signed venue | from bench | 3 | 7 from signing |

- Management clocks: requisition decision 24 hours; interview slot 48 hours after shortlist; written interview feedback 24 hours. Log time lost to these separately and exclude it from HR's score.
- Flag a requisition with no meaningful activity for a configurable number of working days (default 3). Meaningful means a candidate moved stage, was added, was interviewed or received an offer. Editing a note does not count.

### 6.3 Fair hiring and conflict of interest

- Mandatory on every candidate: source, referral name if referred, and a relationship declaration.
- HR staff, interviewers and approvers declare any personal or family relationship with a candidate. The declaration is repeated at the offer stage.
- **A declared conflict removes that person from evaluating, approving or negotiating with that candidate, and the system enforces it.** An independent evaluator and an unconflicted approver are assigned. This applies to everyone, including founders.
- Also flag possible undeclared links from hard matches only, such as a candidate's phone or address matching an employee's record. A shared surname is not a signal.
- Referred candidates go through the same scorecard, assessment and stages as everyone else.
- Structured interview scorecards and role-specific assessments. Interviewers submit scores before seeing other interviewers' scores.
- Required before an offer: department-head approval, salary and budget approval, documented selection reason, and controlled offer-letter approval. An offer above the band needs management approval.
- Keep a complete audit history from requisition to confirmation.

### 6.4 Quality of hire

- KPI 10 counts only the day 30, 60 and 90 reviews.
- Schedule reviews automatically at 7, 15, 30, 60, 90 and 180 days after joining, with the reporting manager as owner. Late reviews follow the normal reminder rules.
- Structured feedback: job knowledge, productivity, attendance, quality of work, behaviour, reliability, achievement of targets, training needs, probation outcome, retention. Fill attendance and retention from system data.
- Keep the 7- and 15-day forms to a few quick ratings. Use the full form from day 30.
- Also ask the new employee, separately and briefly, about onboarding quality, management support and clarity of role. Show this beside the hire's rating so a poor outcome is not automatically blamed on recruitment.
- Analyse by recruiter, department, source and role. Show sample sizes, and show no ranking below a configurable minimum (default 5 hires).

---

## 7. End-of-day report

- Auto-generate from CRM activity: tasks planned, completed, pending, overdue and reasons; recruitment activity, candidates contacted, interviews conducted, offers released; employee issues resolved; attendance discrepancies resolved; pending approvals; next working day's priorities.
- HR adds only explanations, management support required, and anything the system cannot capture. Target: under 3 minutes to submit.
- Remind at 18:30. Due at 19:00. Both configurable.
- A missing report triggers a reminder, then escalation. None is due on a weekly off, holiday or approved leave.
- Management receives one consolidated summary per day.
- A submitted report is locked. Corrections are appended.

---

## 8. Performance scorecard

### 8.1 The 13 KPIs

This is the scorecard in the HR Manager's charter: 13 KPIs, 100 points, scored monthly across all companies covered, with a breakdown per company. Points, targets and formulas are configurable and versioned. A past score keeps the version it was calculated with.

| # | KPI | Measure | Target | Points |
|---|---|---|---|---|
| | **Recruitment** | | | **50** |
| 1 | Positions closed within SLA | Positions joined within the band's deadline ÷ positions due in the month | 85% or more | 20 |
| 2 | Quality of hire | Hires still employed and rated "meets expectations" at day 90 ÷ hires reaching day 90 in the month | 85% or more | 15 |
| 3 | Shortlist speed and quality | (a) First shortlists on time; (b) interviews per offer | (a) 90%; (b) 4 or fewer | 5 |
| 4 | Offer conversion | (a) Offers accepted ÷ made; (b) joined ÷ accepted | (a) 80%; (b) 90% | 5 |
| 5 | Bench readiness and venue launches | (a) Repeat roles holding 3 standby candidates; (b) new-venue Relationship Managers joined within 7 days of signing | (a) 100%; (b) 100% | 5 |
| | **HR operations and compliance** | | | **20** |
| 6 | Statutory compliance | Filings and payments on or before the due date with proof; no notices or penalties | 100%, zero notices | 10 |
| 7 | Payroll input accuracy | (a) Inputs submitted by cut-off; (b) corrections after payroll is run | (a) 100%; (b) zero | 5 |
| 8 | Documentation completeness | Employees with a complete file within 7 days of joining | 100% | 5 |
| | **People and performance** | | | **20** |
| 9 | KRA scorecard closure | Employees with a scored monthly KRA by the 5th | 100% | 5 |
| 10 | Onboarding and probation reviews | Day 1 induction done; day 30, 60 and 90 reviews documented | 100% | 5 |
| 11 | Attrition control | (a) Monthly voluntary attrition; (b) exit interviews completed | (a) 4% or less; (b) 100% | 5 |
| 12 | Grievance and discipline closure | Grievances closed within 7 working days; disciplinary actions documented | 100% | 5 |
| | **Reporting** | | | **10** |
| 13 | Reporting discipline | Weekly hiring tracker by Monday 10:00; monthly HR report by the 5th | 100% on time | 10 |

**Scoring, from the charter:** full points at target, half points within 10 percentage points of target, zero below that. KPIs 6 and 13 are pass or fail.

**Gaps the charter leaves open. Use these defaults and list them for the owner to confirm:**
- Where a KPI has parts (a) and (b), each part carries half the points.
- Measures that are not a percentage of completion need their own half-point band: interviews per offer, more than 4 and up to 5; payroll corrections, exactly 1; voluntary attrition, more than 4% and up to 6%.
- KPI 2: if fewer than 3 hires reach day 90 in the month, use the last three months together.

If the CRM has no record for a KPI's source (monthly KRA scores, standby bench, statutory filings, payroll corrections, exit interviews), build the minimum record needed to capture it.

### 8.2 Operating discipline indicators (shown, not scored)

The 13 KPIs do not include task or checklist discipline. Show these beside the score with their own trend, and let them drive exceptions and escalations: on-time task completion, checklist completion, CRM compliance, end-of-day reports submitted on time, and repeated extensions. They carry zero points unless the owner adds them to a later scorecard version.

### 8.3 Fairness rules

- Measure outcomes and ratios, so creating many small tasks earns nothing.
- Exclude time lost to a confirmed external dependency or a late management commitment (requisition approval, interview slot, feedback). Show what was excluded and who confirmed it.
- If a KPI has no data in the period, leave it out and spread its points across the rest. If less than 60 of the 100 points can be measured, show "Insufficient data" with no rating.
- Run the first full month in shadow mode: calculated and visible to management, not used for ratings.
- The person being scored can see the score, the formula and every record behind it, and can dispute a record.

### 8.4 Ratings

90 and above Exceeds; 75 to under 90 Meets; 60 to under 75 Below expectations; under 60 Unacceptable, needs management review.

**Scores inform decisions. They must never automatically trigger disciplinary action, an improvement plan, a pay change or termination.** Build no such automation or integration.

Show daily operational indicators beside weekly and monthly scores.

---

## 9. Integrity checks

Raise a flag for management review when the system finds:

- duplicate task entries
- unusual bulk updates (default: 10 or more records changed by one person in 5 minutes)
- repeated deadline extensions (default: 2 or more)
- tasks rejected or reopened more than once
- recruitment records with no meaningful progress
- end-of-day claims that do not match CRM records
- attempts to backdate or alter closed records

Word flags neutrally ("needs review", with the evidence) and never as misconduct. The reviewer records an outcome: explained, corrected or confirmed. Only confirmed items may affect a score.

---

## 10. Dashboards

### 10.1 HR management dashboard

Tasks: total assigned, scheduled today, completed, completed on time, pending, overdue, high-priority pending, awaiting approval, rejected and reopened, without updates, blocked by dependencies. Also: daily checklist completion %, CRM compliance %, recruitment activity today, overall performance against KPIs.

Filter by employee, department, company, location, priority and date range. Design for the 30-second read: a handful of headline numbers and what needs attention first, detail below.

### 10.2 Recruitment dashboard

Open positions, days open, deadline, overdue positions, candidates sourced, qualified candidates shortlisted, interviews scheduled and conducted, no-shows, offers released and accepted, joined, failed to join, average time to hire, cost per hire, performance by source, reasons for delay, stage where candidates get stuck.

### 10.3 "Management Attention Required" (CEO)

Exceptions only: critical overdue tasks; high-priority tasks without updates; recruitment past deadline; repeatedly postponed tasks; missing end-of-day reports; incomplete checklists; pending management approvals; grievances past their limit; declining recruitment quality; unresolved attendance discrepancies; missing employee documents; potential conflicts of interest; significant performance deterioration.

Each item shows the responsible person, how long it has been open, the latest explanation, business impact and recommended next action, with the action available in place (approve, reassign, comment, escalate). Rank by impact and age. Generate impact and recommendation from defined rules, and make the rule visible. When nothing needs attention, say so.

### 10.4 Individual view

Each employee sees their own tasks, checklists and scorecard. Managers see their team's.

### 10.5 Rule for every metric

One definition per metric in one shared service, used by dashboards, reports and scorecards alike. Every number is clickable and opens exactly the records it counts, with the same filters applied.

---

## 11. Reports

Daily HR activity; daily pending and overdue; weekly HR performance; weekly recruitment; monthly HR management; recruitment quality; attrition; department-wise manpower; HR compliance; task delay and accountability; repeated process violations.

Each supports date filters, comparison with the previous period, PDF and Excel export, and scheduled delivery. Generate from system data only. Exports respect the viewer's permissions.

---

## 12. User experience

- Use the CRM's existing design system. Clean, professional, fast.
- Fully usable on a phone. Acknowledge, update, submit and approve must each take no more than two taps from the notification.
- Colour-code priority, and always pair colour with a label or icon.
- Build proper loading, empty and error states.
- Never ask for information the system already holds.

---

## 13. Phases

| Phase | Build | Done when |
|---|---|---|
| 0 Audit | Inspect architecture, backend, frontend, database, auth and permissions, HR, employee, attendance, recruitment and task modules, notifications, scheduled jobs, email and WhatsApp integrations, design system. Write `AUDIT.md` (exists / reuse / improve / build), gaps and weaknesses, `ROADMAP.md`, and the data model with relationships | Files committed; existing test suite run and its baseline recorded |
| 1 Foundations and tasks | Sections 2 and 3 | AC 1, 7, 8, 14 pass |
| 2 Follow-up engine | Section 4 | AC 2, 3, 4, 15, 16 pass |
| 3 Checklists and daily report | Sections 5 and 7 | AC 5, 6 pass |
| 4 Recruitment | Sections 6.1 to 6.3 | AC 9, 10 pass |
| 5 Quality and scoring | Sections 6.4, 8 and 9 | AC 11, 12 pass |
| 6 Dashboards and reports | Sections 10 and 11 | AC 13, 17 pass |
| 7 Release readiness | Full regression, security review, migration rehearsal, deployment and rollback runbook, user guides and SOPs per role, completion report | Every AC re-run and passing; owner decides on deployment |

If attendance, grievance, document or exit records do not exist in the CRM, build only the minimum record this spec needs and note it in `ROADMAP.md`. Do not build a payroll engine; payroll items here are checklist tasks.

**Rollout after deployment:** begin with tasks, reminders, five or six daily checklist items and the end-of-day report. Switch on the rest by feature flag as adoption holds.

---

## 14. Acceptance criteria

Each needs an automated test where possible, plus one end-to-end run with evidence (test name, output or screenshot path). Control time in tests; do not wait for real hours to pass.

1. Management assigns a task and HR receives a notification.
2. An unacknowledged task triggers a reminder.
3. An overdue task requires an explanation.
4. An unresolved task escalates through the configured hierarchy, and one person holding several levels gets one message.
5. A recurring checklist generates automatically, and running the job twice creates no duplicates.
6. An incomplete recurring item stays visible after its due date.
7. An employee cannot alter historical completion records through the UI, the API or a direct update by the application's database user.
8. Management can reject and reopen an incorrectly completed task.
9. Recruitment delays are identified automatically.
10. A declared referral conflict requires independent approval, and the conflicted person is blocked by the server.
11. New-employee reviews are scheduled automatically at all six milestones.
12. A score can be independently recalculated from its source records and matches, including half points, pass/fail KPIs, excluded delays and missing data.
13. Reports match the underlying CRM records.
14. Unauthorised users cannot reach confidential HR data through pages, API, exports or links. Test every role.
15. Completed tasks stop generating reminders.
16. Failed notifications are retried and logged.
17. Every dashboard metric traces to its source records.
18. All existing functionality still works: the baseline from Phase 0 passes with no new failures.

---

## 15. Completion report

Write `docs/hr-ops/COMPLETION_REPORT.md`: features implemented; features tested; results with evidence for each acceptance criterion; existing issues resolved; remaining limitations; integrations needing configuration; production readiness; recommended improvements.

Report failures and gaps plainly. Do not claim completion for anything that has not been implemented and verified.

---

## 16. Owner decisions

### 16.1 Decided (21 December 2026)

| Decision | Answer |
|---|---|
| Scorecard | The 13-KPI scorecard in the HR Manager's charter (section 8) |
| Who verifies HR's work | The Managing Director only, for now |
| HR working hours and weekly off | 10:00 to 19:00, Sunday off |

### 16.2 Still open

Build with the default shown and keep it configurable. Collect these into one list for the owner; do not stop for them.

| # | Decision | Default until answered |
|---|---|---|
| 1 | Unconflicted approver when the MD is the one with the conflict | Another person in the Management role; if there is none, the approval stays blocked |
| 2 | Defaults for the charter's scoring gaps | As listed in 8.1 |
| 3 | WhatsApp number for internal alerts, separate from the customer-facing one | In-app and email only until chosen |
| 4 | Members of the POSH Internal Committee | None assigned; restricted type stays locked |
| 5 | Data retention periods | Keep everything |
