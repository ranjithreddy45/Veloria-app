# HR-ops decisions

Each entry: the decision, why, and the date. Newest last. "Owner" means the Managing Director; anything marked **Owner to confirm** is built with the stated default and collected in [ROADMAP.md](ROADMAP.md#owner-questions).

---

### D0. Spec version (21 Dec 2026)
The owner reported that SPEC.md changed in sections 1.3, 2.2, 3.2, 5.2, 6.4, 7, 8, 14 and 16 and asked for planning documents and built work to be corrected. **No earlier version existed anywhere**: no `docs/hr-ops`, branch, PR, local session or built code was found (searched every local worktree, all GitHub branches and PRs, and this Mac's session history). So nothing needed correcting; Phase 0 starts from the 21 December version. The decisions below already reflect the changed sections:
- 1.3 one person carries most work; escalation levels can resolve to one person; management clocks; MD is the only verifier → D7, D11, D12.
- 2.2 HR works 10:00–19:00 Mon–Sat → D8.
- 3.2 verifier never the assignee, default MD, pending verification never counts against HR, auto-verify list → D11.
- 5.2 seed lists incl. scorecard-dependent items (active) and two suggestions (inactive) → ROADMAP Phase 3.
- 6.4 KPI 10 counts only day 30/60/90; short day-7/15 forms; new-employee feedback beside the rating → ROADMAP Phase 5.
- 7 EOD report auto-generated, 18:30/19:00 → ROADMAP Phase 3.
- 8 the charter's 13-KPI scorecard, scoring rules and gap defaults → D14.
- 14 acceptance criteria incl. AC 18 baseline → AUDIT §7, PROGRESS.
- 16 decided items and five open items → ROADMAP owner questions.

### D1. Work location (21 Dec 2026)
All work happens on a feature branch (`hr-ops/phase-N-…`) in a local worktree on the developer's Mac, never on the production server, against synthetic data only. Integration tests run in CI against `veloria_test`. Nothing is merged or deployed without the owner (spec 0.3).

### D2. Tasks: a new `HrTask`, not the CRM `Task` (21 Dec 2026)
The CRM `Task` model's status enum is shared with sales follow-ups and cadences (15+ files); adding the spec's 9 statuses would change sales behaviour. `ExecutionTask` is bound to event plans and stores "delayed" as a status, which the spec forbids. A new `HrTask` + `HrTaskEvent` keeps both untouched. To avoid a "second task list" for staff, HR tasks are to appear in `/my-work` alongside CRM tasks — **moved to Phase 2** (amended 21 Dec, see D27): Phase 1 ships the pages under one HR-ops module, and assignees reach their tasks from the notification link.
*Spec 0.2 says never create a second task system beside an existing one.* This is a deliberate, recorded exception: the existing systems cannot carry the spec's lifecycle without breaking sales. **Owner to confirm.**

### D3. Who is a person (21 Dec 2026)
Subjects of HR-ops records (assignee, reviewee, candidate's eventual employee) are keyed on `Employee.id`; actors (who clicked) on `User.id`. HR-ops never reads `FinEmployee` or `StaffProfile`. The duplicate person tables are reported to the owner (AUDIT §1) and **not merged** — merging is a stop point.

### D4. Companies (21 Dec 2026)
New tables reference companies with `legalEntityId` → `LegalEntity.id`. Where HR-ops reads existing tables keyed by the `"BILLION"`-style string, it maps through `LegalEntity.shortCode`. DigiMark is added by creating its calendar, grants and templates — no code change (spec 1.1).

### D5. Roles: a server-side grant table (21 Dec 2026)
`User.role` is single-valued and the session cookie cannot grow (431 incident). HR-ops roles (CEO/Founder, Management, HR Head, HR Executive, Recruiter, Department Head, Auditor, Verifier, POSH committee member) are rows in `HrOpsRoleGrant (userId, role, legalEntityId?, departmentId?, location?)`, resolved on the server per request. "Reporting Manager" is derived from `Employee.reportingManagerId`, "Employee" from a linked `Employee.userId`. No names are hard-coded; grants are made in a settings screen.

**Recorded exception to spec 0.2** ("never create a second … permission layer"). Why the existing ones cannot carry it: `User.role` holds one value; `RolePermission` overrides apply to a whole role, never to one person; and none of the six mechanisms has company/department/location scope. Adding scope to the session would re-create the 431 cookie overflow. To reverse: drop `HrOpsRoleGrant` and point `hrOpsCan()` back at `sessionAllows` alone. **Owner to confirm.**

### D6. One access check for HR-ops (21 Dec 2026)
All HR-ops pages and actions decide access with the pure functions in `src/lib/hr-ops/access.ts` (`taskAccess`, `canAssignTasks`, `canAdministerHrOps`) applied to a Viewer built on the server from the grant table and the org chart (`src/lib/hr-ops/server/context.ts`). *Amended 21 Dec:* there is no single `hrOpsCan()` and `sessionAllows` is not consulted — HR-ops power comes only from HR-ops grants, never from the CRM role table, so CRM permission overrides cannot widen it. The CRM permission `hr:read` decides only whether the menu entry shows (D27). The pre-existing override mismatch in ~250 other action files is reported (AUDIT §2) but not refactored here — out of scope.

### D7. Recipient resolution (21 Dec 2026)
Escalations resolve every level's recipients first (assignee → reporting manager → Management grant → CEO grant), remove duplicates by user, and send one message per person at the highest level that person holds (spec 1.3, AC 4).

### D8. Business calendar beside, not instead of, leave-calc (21 Dec 2026)
A new `HrWorkCalendar` (per company, optional team key: hours, weekly offs) plus the existing `Holiday` table, through one unit-tested service (`src/lib/hr-ops/calendar.ts`). Seeded: HR 10:00–19:00, Sunday off; Veloria sales Tuesday off. `src/lib/hr/leave-calc.ts` (hard-coded Sat/Sun) is **not** changed: it feeds leave counts and payroll loss-of-pay, so changing it is a payroll change. Recorded as a gap for the owner.

### D9. Append-only audit at database level (21 Dec 2026)
`HrOpsAuditEvent` and the task/checklist/EOD event tables are protected by Postgres triggers that reject UPDATE and DELETE and overwrite `createdAt` with `now()` on INSERT. Prisma `db push` cannot create triggers, so they are installed idempotently from `prisma/bootstrap.ts` (the repo's existing place for raw DDL — partial unique indexes, dedup guards). Trigger precedent: `installLedgerGuard()` in `src/actions/finance.actions.ts` creates the `fin_balance_check` constraint trigger. Completion times on mutable rows (`HrTask.completedAt`, `HrChecklistInstance.completedAt`, `HrEodReport.submittedAt`) get a second trigger: set from `now()` when first written, never changed afterwards, rows never deleted. Rejected attempts are logged for the integrity flags (spec 9). Corrections are new rows with reason and approver (spec 2.3, AC 7).

### D10. Schema changes: additive `db push` + down scripts (21 Dec 2026)
Production applies schema with `prisma db push` (not migrations). Every HR-ops change is additive (new tables, nullable columns); no `@unique` on existing tables (it fails the production push when duplicates exist). Each phase ships `docs/hr-ops/migrations/phase-N.down.sql` that drops exactly what the phase added, rehearsed up and down on a database built from the production schema before any deploy.
Conflict in the repo's own docs: `knowledge-base/25-final-system-index/35-ai-context-guide.md` says "No DB Push in Production" and asks for explicit SQL migrations, while every deploy script (`scripts/deploy-vps.sh`, `scripts/vercel-build.sh`, `/root/vg-safe-deploy.sh`) runs `prisma db push` and `prisma/migrations` holds only 4 old migrations. HR-ops follows what production does and also ships explicit up/down SQL per phase, so either path works. **Owner to confirm** which is the rule.

### D11. Verification (21 Dec 2026)
Verifier is a grant role (D5), never hard-coded. Until the owner grants it, verification items wait and are shown as "No verifier assigned" in the attention view; they never count against HR (spec 3.2). The server rejects verification by the assignee. Auto-verify is a per-category flag management controls.

### D12. Approval centre is a read model (21 Dec 2026)
The approval centre (spec 4.3) lists HR-ops decisions (verifications, extensions, corrections) (from Phase 4 also requisitions, offers and conflict-of-interest reviews) plus existing queues it can read (leave, regularization, reimbursements) with age and due time. It does not replace the existing approval flows; new HR-ops approvals get their own due times and escalate like tasks.

### D13. Outbound messages: one outbox, sandbox by default (21 Dec 2026)
New `HrOpsDelivery` table with the spec's unique key (record + rule + occurrence + recipient + channel), statuses queued/sent/delivered/failed, attempts and back-off, modelled on `LeadAlertDelivery`. Channels reuse `notify`, `sendEmail`, `sendWhatsApp`. A sandbox switch logs instead of sending unless `NODE_ENV=production` **and** the HR-ops send flag is on. WhatsApp stays off until the owner picks an internal number (open item 3).

**Recorded exception to spec 0.2** ("never create a second … notification service"). It is not a second sender: every message still goes out through the existing `notify`, `sendEmail` and `sendWhatsApp`. It adds the stored, keyed delivery record the spec requires (2.4), which the in-app `Notification` row cannot hold (no status, channel or dedupe key) and `LeadAlertDelivery` is hard-wired to one lead. To reverse: drop `HrOpsDelivery` and call the three senders directly. **Owner to confirm.**

### D14. Scorecard: new, versioned, never tied to pay (21 Dec 2026)
The 13-KPI charter scorecard gets its own versioned definition and result snapshot. The existing KRA engine is not reused: it maps scores to a payout %, which spec 8.4 forbids. Gap defaults from spec 8.1 are applied and listed for the owner.

### D15. Feature flags: a small runtime table, all off (21 Dec 2026)
Existing flags are compile-time constants or env vars defaulting on. HR-ops modules need runtime switches for the staged rollout (spec 13), so a `HrOpsFlag` table (key, enabled, updatedBy) is read on the server; every flag defaults to off; changes are audited.

### D16. Jobs (21 Dec 2026)
The HR-ops engine (reminders, escalations, checklist generation, delivery drain) runs as a sub-job of the 5-minute `fast` lane under `withCronLease`, with claim-first unique keys so double runs cannot double-send. Open risk: the `fast` lane is driven by a GitHub Actions schedule; production's real cron schedule needs checking on the server before go-live.

### D17. Tests (21 Dec 2026)
HR-ops logic lives in pure, unit-tested modules with an injected clock (no real waiting). HR-ops integration tests refuse to run unless the database name ends in `_test`. E2E adds seeded HR, Management and Employee users.

### D18. Exports (21 Dec 2026)
CSV via the existing `src/lib/csv-export.ts`; PDF via the existing print layout. Excel needs a new dependency — decision deferred to Phase 6 and logged here then.

### D19. Recruitment extends the existing ATS (21 Dec 2026)
Phase 4 extends `Rec*` (requisition approval and band, stage-event history, relationship declarations, conflict blocks, blind scorecards, offer approvals, bench) instead of building a second ATS. New tables carry `legalEntityId`.

### D20. Grievances and POSH: minimum new records (21 Dec 2026)
`HelpdeskTicket` is visible to every HR agent, so grievances and POSH complaints get a minimum new record with restricted visibility, routing away from the person complained about, and closure timestamps for KPI 12. POSH stays locked until committee members are granted (open item 4).

### D21. Pre-existing security gaps (21 Dec 2026)
Found during the audit and reported, not fixed in this branch (AUDIT §2). The unauthenticated `/api/health/email?test=` sender is serious enough to fix separately and immediately; proposed to the owner as its own change.

### D22. Two reminder tables, on purpose (21 Dec 2026)
`HrReminderRule` already exists for date-based HR reminders (birthdays, work anniversaries, document expiry; `cron/hr-reminders`, `src/lib/hr/reminders-cron.ts`). The spec's rules are task-lifecycle rules (acknowledge, before due, overdue, escalate) evaluated in working time, so they live in `HrOpsReminderRule` and run in the HR-ops engine. Both send through the same channels. The existing reminder cron is not changed (its weak spot — sends before stamping, UTC midnight — is in AUDIT §5). Merging the two later is possible once the HR-ops engine is proven.

### D23. No new columns on Employee or EmployeeJourney (21 Dec 2026)
Probation dates and exit type are needed for KPIs 10 and 11. Columns on `Employee` / `EmployeeJourney` would touch existing employee tables, a spec 0.3 stop point. They go in one-to-one side tables (`HrEmployeeProbation`, `HrExitDetail`). If the owner prefers columns later, the data moves in one additive step.

### D24. Settings in tables, not code (21 Dec 2026)
Every threshold the spec calls configurable (EOD times, caps, retries, approval due time, inactivity days, bulk-update limit, extension limit, sample size, management clocks) is a row in `HrOpsSetting`; band deadlines and optional stages are rows in `RecBandPolicy`; retention periods are rows in `HrRetentionPolicy`, with nothing deleted until the owner approves (open item 5).

### D25. Spec challenges recorded (21 Dec 2026)
- **Recurring tasks** (spec 3.4) are built in Phase 3, not Phase 1: they need the same period generator as checklists (idempotent per period, working days only). Building it twice would create two generators.
- **"Timeline" view** (spec 3.4) is built as a per-task history timeline plus a date-axis view of tasks by due date. A full Gantt is not built unless the owner asks: no acceptance criterion depends on it and the repo has no Gantt component.
- **"Block update and delete at database level"** (spec 2.3) binds the application's own database user too, so a mistaken record is corrected only by a new row — which is what the spec intends.

### D26. Guards install themselves (21 Dec 2026)
Production deploys run `prisma db push` but not `prisma/bootstrap.ts`, so the database guards (D9) are also installed lazily: once per server process, before HR-ops work, `ensureHrOpsGuards()` reads a version marker (`HrOpsSetting` `db.guardsVersion`) and installs only when it is missing or older, under a Postgres advisory lock (safe with 4 pm2 workers) and a 30-second transaction timeout. Bootstrap always reinstalls.

### D27. Menu visibility vs access (21 Dec 2026)
The "HR accountability" menu entry shows to holders of the CRM permission `hr:read` (HR, admins, finance, auditor), because the sidebar can only filter on CRM permissions. That is visibility only: what anyone may see or do is decided by HR-ops grants on the server (D6). People without `hr:read` who are assigned a task reach it from the notification link; listing HR tasks in `/my-work` for them is Phase 2.

### D28. Who may be assigned (21 Dec 2026)
An assigner may pick only employees of companies they may assign in, and the server checks the assignee's company as well as the task's. An unscoped Management/CEO/HR Head grant covers every company, so the HR Manager (who serves three companies) can be assigned work for any of them by unscoped management.

### D29. Super Admin is a bootstrap, not a bypass (21 Dec 2026)
A CRM Super Admin may administer HR-ops only while nobody holds an unscoped CEO/Management grant — to make the first grants. Nobody can grant a role to themselves, except that first Management/CEO grant. So an HR person who is also a CRM Super Admin cannot give themselves Management or switch on auto-verify for their own work. (Independent review, Phase 1.)

### D30. Evidence and other Phase 1 review fixes (21 Dec 2026)
- Evidence files are judged by their bytes, not by what the browser claims: declared type, data-URL type and file signature must agree, and only JPG/PNG/WEBP/PDF are accepted (`src/lib/hr-ops/evidence.ts`). Opening uses the stored type. This closed a stored-XSS route found in review.
- Company-scoped grants and calendars use `onDelete: Restrict`, so deleting a company can never silently widen a grant to "all companies".
- A completed task can be changed only by reopening it; its verifier, verification and submission are frozen at database level.
- The task list is scoped in the query (not filtered after a capped fetch), and says so if more than 2,000 tasks match.
- **Known limit:** the database owner can `DISABLE TRIGGER`. Today the app connects as the table owner, so the guards stop the app and its users, not someone with the database password. The real fix is a separate database role for the app that does not own the tables — **owner question 15**.

### D31. Escalation: one message per person per step (21 Dec 2026)
Every level reached is resolved to people (reporting manager — or management when there is no manager with a login —, management, CEO), duplicates are removed, and each person gets ONE message at the highest level they hold. A person is messaged again only when their highest reached level rises. In the spec's own case — the HR person's reporting manager is also the CEO — that person hears at day 1 (as manager) and at day 3 (critical, as CEO), never twice at once and never twice for the same level; a task first seen late gives them one message at the top level. The "occurrence" is the current deadline, so an approved extension starts the ladder again; on reassignment the new manager is escalated to and a pending explanation stays with the task. **Owner to confirm** (question 16); the stricter alternative — one escalation message per person per task, ever — is a one-line change.

### D32. How the 4.1 rules are read (21 Dec 2026)
- Rules store an explicit unit — minutes, hours or working days — so a threshold has no hidden cliff. A working day is the person's own working day (9 hours for HR's 10:00–19:00).
- "Send in the last working window before the deadline": a pre-deadline reminder that falls outside working hours goes out at the last working minute before that point (e.g. Saturday 18:59 for a Monday-morning deadline). If two reminders land in the same window, only the nearer one is sent.
- Any day touched by approved leave counts as leave (half days included): reminders pause, the safe side.
- Rule changes apply from the next tick, including to tasks already overdue (a lowered threshold can fire at once). Labels describe the rule, not its number; the current value is shown beside it.
- Escalation thresholds must rise (manager ≤ management ≤ CEO); the editor refuses otherwise.

### D33. In-app vs outbound channels (21 Dec 2026)
The in-app entry is the stored record: it lands at once, makes no sound and has no push, so it is never held or capped. Quiet hours (outside the person's working hours) and the daily cap (default 20) apply to email — and to WhatsApp and push when they are added — with critical escalations exempt. A person may switch email off; escalations still reach them by every channel.

### D34. Existing issue resolved: fast-lane test (21 Dec 2026)
`src/app/api/cron/fast/route.test.ts` had failed on `main` because its lease mock lacked `withCronLease` (used by the daily sales report). Adding it fixes the test; the AC 18 baseline is now one pre-existing failure (`stranded-leads`).

### D35. Email is live only by explicit choice (21 Dec 2026)
`next start` always sets `NODE_ENV=production`, so a staging copy would count as production. HR-ops email is sent only when NODE_ENV is production AND the server variable `HR_OPS_OUTBOUND_LIVE=1` AND the HR-ops "outbound" switch is on. Otherwise every email is logged as SANDBOXED.

### D36. Phase 2 review fixes (21 Dec 2026)
Claims use the real clock; a message is checked against its task/approval just before sending and dropped if resolved; in-app entries go through `notify.ts` (`writeInAppNotification`: Venue-owner guard, no push); one bad task can't stop the tick; one explanation per deadline (unique); no extension request while an explanation is due (the form asks for the date); an assignee can't cancel their own overdue task to skip the explanation; the daily summary covers everything a person holds or was escalated on and is made once their working day begins; My Work shows "Explain the delay". Administration (rules, calendars) needs an unscoped Management/CEO grant (D29), so a company-scoped manager cannot change other companies' settings.

### D37. Who owns checklist items (21 Dec 2026)
A checklist has one owner role (spec 5.1). Every person who holds that HR-ops role **and has an employee record** gets the items; a login with no employee record owns nothing. The company comes from the grant: a company-scoped grant gives that company, an unscoped grant gives the person's own company. A checklist set to one company goes only to holders who cover that company (an unscoped holder covers every company). Someone holding the role for two companies gets one set of items per company — the unique key is item + owner + company + period (AC 5). The seeded checklists are owned by the HR Head role.

### D38. When items are generated (21 Dec 2026)
- Daily items are made only on the owner's working days: none on the weekly off, a holiday or approved leave (their own calendar, D8).
- Weekly and monthly items are made from the first day of the week or month, so the owner sees them all period.
- **Nothing is ever created already late.** If the job first sees a period after its deadline has passed (the switch was just turned on, or the owner was on leave on the due day), that period is skipped rather than created as missed.
- The job runs in the same five-minute HR-ops tick as the follow-up engine (`server/tick.ts`); every write is keyed, so a second run creates nothing.
- Editing an item raises its version; the change applies to periods made from then on. Each item already made keeps the title, frequency and deadline it was made with.

### D39. Due day and due time (21 Dec 2026)
A weekly item may name a weekday (Monday to Sunday) and a monthly item a day from 1 to 28; with no day, it is due on the last working day of the period. A named day that falls on the owner's day off, a holiday or leave moves to the nearest **earlier** working day in the same period, or, if there is none before it, the next working day after (e.g. a Monday 10:00 deadline on a Monday holiday moves to Tuesday). If the owner has no working day at all in the period, nothing is due. The due time defaults to the end of the owner's working day (19:00 for HR); an item can set its own time (e.g. the hiring tracker at 10:00, the end-of-day item at 19:00).

### D40. Automatic items (21 Dec 2026)
Four items complete themselves the first time the data proves them (spec 5.1), and show "Done (automatic)" with a line saying what the system saw:
- **Review leave applications:** no leave application in the company has been waiting longer than the limit.
- **Follow up attendance discrepancies:** no attendance correction request in the company has been waiting longer than the limit.
- **Review overdue responsibilities:** none of the owner's overdue HR tasks is still waiting for a delay explanation.
- **Submit the end-of-day report:** the owner's report for that day is in (checked again straight after submitting, not only at the next tick). Its deadline is the end-of-day report deadline setting, not a time fixed in the template.

The waiting limit is a setting (`checklist.pendingLimitHours`, default 24 hours). The first three are "nothing waiting right now" checks: true at midnight proves nothing about the day, so they are **judged only in the last hour before the item's deadline** (or after it, which counts as late) — otherwise HR would get on-time credit at 00:05 without doing anything. An automatic item cannot be ticked by hand — the screen and the server refuse — and the database accepts "done (automatic)" only for an automatic item and only without a person's name on it.

A missed automatic item can be closed late only by the report rule, which is tied to that day's own report: writing a missed report late (allowed for 7 days) closes that day's item as done late. The other three rules look at today's data, which says nothing about a past day, so those items stay Missed.

### D41. Missed items and late completion (21 Dec 2026)
An item not done when its period ends becomes **Missed** (spec 5.1). It stays on the owner's list and in the team view, counts in the figures, and can still be closed — but only as **Done late**, never on time. The database enforces this, not the app: it stamps the completion time from its own clock, turns any completion after the deadline (or of a missed item) into "done late", refuses to mark an item missed before its period is over, and refuses any change to an item's owner, company, period, rules or deadline, any edit of a completed item, and any delete (D9). Each item keeps a copy of its rules (how it is proven, what proof, what "done" means, its data rule) from the moment it was made, so a later template edit changes only items made after it. A completion is undone only when a verifier rejects one that was waiting for verification.

### D42. Verification and missed-day reasons (21 Dec 2026)
- Each item proves completion one of three ways: **automatic** (D40), **proof** (the owner adds a note or a file, as the item asks), or **verifier** (a Verifier or Management for that company confirms it, never the owner; seeded for payroll preparation and payroll inputs).
- A verifier who rejects a completion must say why. The rejection reopens the item — or puts it back to Missed if the period is over — and tells the owner. A verified item can no longer be changed.
- Missed daily items are explained together: **one short reason per person per day** (5 to 500 characters) covers all of that day's missed or late daily items, written once and never edited — not the seven-question form, which stays for assigned tasks (spec 5.1).
- Who sees an item: the owner, their managers, and HR-ops roles that read everything for that company.

### D43. Recurring tasks share the checklist generator (21 Dec 2026)
Recurring tasks (spec 3.4, deferred from Phase 1 by D25) use the same period and deadline rules as checklists (D38, D39), on the assignee's calendar, and create ordinary HR tasks — one per period — that then follow the normal task life, reminders and escalation. The person who set up the recurrence is the assigner of every task, and the assignee is told in-app as for any new task. Anyone who may assign tasks in that company can set one up; the assignee must be an active employee with a login. They follow the "tasks" switch alone. The assigner must cover both the chosen company and the assignee's own company, as for a one-off task. A second run never makes a second task for the same period: each generated task gets a row in a new table, `HrTaskRecurrenceRun`, unique on (recurrence, period), written in the same transaction as the task — a parallel run fails there and its task is rolled back. (A first draft put that unique key on `HrTask` itself; the review moved it to the new table, because the safety rules forbid a unique key on an existing table.) `HrTask` only gains a nullable `recurrenceId` link.

### D44. End-of-day report: who writes it and when (21 Dec 2026)
- **Writers** are the holders of the roles in the `eod.roles` setting (default HR Head and HR Executive) who have an employee record. No report is due on their weekly off, a holiday or approved leave.
- **Times** (setting `eod.times`, all editable by management): reminder 18:30, deadline 19:00, then a "your report is not in" message; escalation **60 working minutes after the deadline** — for HR's 10:00–19:00 day that is 11:00 the next working morning. The escalation goes to the writer's reporting manager, or, if there is no manager with a login, to management covering the writer's company.
- **Management summary** at 19:30: one message per recipient per day ("3 of 4 in"), counting only the writers that recipient covers.
- Reminders are dropped if the report arrives before they are sent.
- Reports are chased for the last 7 days (the late-writing window), so an escalation that lands after a weekend and a holiday is still sent — but never for a day before the report was switched on, or before the person became a writer.
- A reporting manager whose login is inactive, or who has left, counts as no manager: the escalation goes to management.

### D45. End-of-day report: content, lock and late writing (21 Dec 2026)
- The CRM fills the report on the server at the moment of submitting (never taken from the browser): tasks completed, due today, overdue with their latest reason; the day's checklist (done, open, missed); recruitment activity; employee issues resolved (completed tasks in the employee-relations category); attendance corrections decided; approvals waiting on the writer; and the next working day's priorities.
- Recruitment counts use the recruitment module as it is today: candidates added, interviews completed and offers sent by the writer. **"Candidates contacted" waits for Phase 4**, which adds the stage history it needs.
- The writer adds only three things: explanations, support needed from management, and other work the system cannot see. An explanation is **required** whenever a task is overdue, a checklist item is missed, or an open item is already past its deadline. Items not yet due (a 19:00 item at 18:40) don't count, and the "submit the end-of-day report" item counts as done by the submission itself.
- On submit the report is **locked by the database**. Corrections are added underneath, by the writer or management, and never change the original (spec 7).
- A missed report can still be written late, for up to 7 days back; it shows as late.

### D46. No per-item checklist reminders (21 Dec 2026)
Checklist items do not send their own reminders. With 50 seeded items per owner, 15 of them every day, one message per item would break the daily message cap (D33) and bury the messages that matter. The owner's list, the "HR checklist today" card in My Work and the end-of-day report (which must explain anything open or missed) do that job. The only checklist messages are "to verify" (to verifiers) and "not accepted" (to the owner).

### D47. Seeds, switches and the go-live choice (21 Dec 2026)
- "Seed defaults" in HR-ops settings adds the spec 5.2 checklists once, owned by the HR Head role: daily (15 items), weekly (13), monthly (14) and the eight scorecard items — all active — plus the two suggested additions, switched off. It never overwrites a checklist or item that already exists. The spec gives no day for two scorecard items; they default to the 15th (statutory filings) and the 25th (payroll inputs cut-off). **Owner to confirm** (question 19).
- Checklists and recurring tasks sit behind the `checklists` switch, the end-of-day report behind `eod`; both are off by default. Checklist templates and end-of-day settings are changed by management only (D29).
- At go-live the spec suggests starting with five or six daily items (spec 13). Every seeded checklist is active, so management may want to switch most items off before turning `checklists` on. **Owner choice** (question 18).

## Phase 4 — recruitment (21 Dec 2026)

### D48. Recruitment extends the ATS, it does not replace it (21 Dec 2026)
The existing `/recruitment` module (`Rec*` tables) stays the place where candidates, interviews and offers are worked. Phase 4 adds new tables beside it (requisition, stage history, clocks, delay flags, declarations, conflicts, evaluators, scorecards, approvals, bench) and four nullable columns (`RecCandidate.referralName`, `RecCandidate.referredByEmployeeId`, `RecApplication.hrStage`, `RecOffer.selectionReason`); no unique key on an existing table. The ATS actions call hooks in `server/recruit-hooks.ts`; with the `recruitment` switch off (the default) every hook does nothing and the ATS behaves exactly as before.

### D49. A requisition is one job opening, approved by management (21 Dec 2026)
One requisition per job opening (unique `jobOpeningId`). Raised by a recruitment role or a department head, with a business reason and an owner who holds HR Head, HR Executive or Recruiter for that company. Approved or declined by a CEO or Management grant holder for that company, never by the person who raised it (also enforced by the database). Approval copies the band policy and fixes the deadlines; the hiring clock starts at approval. A decline needs a note and cancels the requisition. Position steps: JD finalised, published, then filled (automatically, D57), on hold or cancelled — hold and cancel need a reason.

### D50. Deadlines are calendar days, ending 23:59 IST (21 Dec 2026)
Spec 6.2 states the band table in calendar days, so the shortlist, offer and join deadlines are the end of the IST day N calendar days after the clock start (approval; for LAUNCH, the signing date). Weekends and holidays are not skipped. The table is editable (`RecBandPolicy`, management only, versioned and audited); a row can be specific to urgency and complexity, and the most specific active row wins. LAUNCH has shortlist 0 — it shortlists from the bench, so there is no shortlist deadline.

### D51. Management clocks are calendar hours (21 Dec 2026)
Requisition decision 24 h, interview slot 48 h, written feedback 24 h (editable, `recruitment.clockHours`), counted in **calendar hours** — the spec gives them in hours, and management and interviewers are not on HR's working calendar. Each clock is logged with start, due and met times. Time past due is management's, stored per requisition for Phase 5 to subtract from HR's figures (`hrAttributableLateMinutes` merges overlapping clocks so the same hour is not subtracted twice). *Amended after review: which clocks count, and how, is D69–D70; clocks close with their requisition, D77.*
- Requisition decision: starts when raised, met at approve or decline.
- Interview slot: starts when an application reaches Shortlisted; met when an interview is scheduled or the candidate leaves Shortlisted.
- Written feedback: starts when an interview is marked completed; owned by the interviewer; met when they submit their scorecard.

### D52. Inactivity is working days on the owner's calendar (21 Dec 2026)
A requisition is inactive after N working days (default 3, `recruitment.inactivityDays`) on its owner's calendar with no meaningful activity. Meaningful = a candidate added, moved stage (forward, backward or exit — *after review, a backward move counts too, as written here; the first build left it out*), interviewed, or given an offer; an interview booked without an application counts for the candidate's latest one, as when it was scheduled. Notes, edits and pool-stage changes in the ATS do not count. The count starts from the latest of approval, the last meaningful activity and the last resume from hold. Each inactive spell is one flag (occurrence = the last activity time), so a second run never raises it twice; new activity closes it.

### D53. Delay flags and messages follow Phase 2 (21 Dec 2026)
A breached shortlist, offer or join deadline, and inactivity, each raise one `RecDelayFlag` (unique on requisition, kind, occurrence). The owner is messaged at once; the escalation ladder uses the Phase 2 thresholds (manager after 1 working day, management after 2, CEO after 3) on the owner's calendar, through the same outbox, so a double run never double-sends. A deadline met (late) closes its flag; a flag on a requisition that is no longer running closes. The owner explains a flag once (append-only reason). Management clocks past due remind their owner (management, for a requisition decision) and escalate to the CEO.

### D54. The 16-step pipeline sits beside the ATS stages (21 Dec 2026)
`RecApplication.hrStage` holds the spec 6.1 stage; the ATS's own six stages are kept in step (Sourced/Resume screening → Screening; HR screening → Submissions; Interview scheduled … Salary negotiation → Interview; Offer released/accepted/Joining confirmed → Offered; Joined onward → Hired; Rejected/No-show → Rejected; Withdrawn/Offer declined/Failed to join → Archived). Every change writes an append-only `RecStageEvent` in the same transaction; the database refuses an `hrStage` change without one. Picking an ATS stage while the switch is on moves to the first spec stage it maps to. Exits need a reason (5+ characters) and are terminal; no-show only from Interview scheduled, offer declined only after an offer is released, failed to join only after acceptance; nothing moves back past Joined.

### D55. Skipping a stage (21 Dec 2026)
Moving forward past a mandatory stage needs an approval (`RecApproval` SKIP_STAGE) from Management, decided by someone other than the requester; on approval the move is made. Optional stages by default (owner question 20): band A — assessment, reference verification, salary negotiation; B — reference verification; C and D — none; LAUNCH — resume screening, HR screening, assessment, reference verification. The spine (sourced, interview scheduled, interview completed, offer released, offer accepted, joined) is never optional. An application on a job opening without a requisition has no band, so every stage is optional for it (question 22). The system never skips a stage on its own.

### D56. Hold pauses the deadlines (21 Dec 2026)
Putting a requisition on hold needs a reason; the database stamps when it began. On resuming, the database adds the exact time held to all three deadlines and to `heldMinutes`. Inactivity restarts from the resume. Delay flags close while on hold. Owner to confirm (question 23).

### D57. Milestones come from the stage history; filled is automatic (21 Dec 2026)
Shortlist met = the first candidate reaching Shortlisted; offer met = as many candidates reaching Offer accepted as there are positions; join met = as many reaching Joined. Each is set once. When the join milestone is met the requisition becomes Filled and its job opening Filled. The job opening's own status follows the requisition (hold, resume, cancel); while a requisition exists, the ATS's own Hold/Cancel/Filled buttons are refused in favour of the requisition screens.

### D58. Offer stages follow the offer itself (21 Dec 2026)
Offer released and offer accepted can only be reached through the ATS offer (status Sent, Accepted), so its prerequisites can't be stepped around. Creating an offer moves the candidate to Salary negotiation; Sent moves to Offer released; Accepted to Offer accepted; Hire moves through Joining confirmed to Joined.

### D59. Offer prerequisites (21 Dec 2026)
Before an offer is sent: a documented selection reason (10+ characters), the candidate's and the sender's offer-stage declarations, and approved department-head, budget and offer-letter approvals; plus a management approval when the CTC is above the requisition's band top. A requisition with no band top counts as above band (question 24), so management sees every offer until a top is set. Department-head approval goes to the head of the position's department (D71) and falls back to Management when there is none or they are all conflicted; the offer letter is approved by HR Head or Management, never the requester.

### D60. Declarations (21 Dec 2026)
- The candidate's source is mandatory; a referral (any source containing "referr") also needs the referrer's name, and a referral by an employee records that employee.
- HR records the candidate's own declaration of relationships with staff.
- Everyone who evaluates, approves, negotiates or decides for a candidate first declares their own relationship with them (a one-click "no relationship" is enough), and declares again at the offer stage.
- Declarations are append-only. A declared relationship, and a referral by an employee, create a conflict that is **confirmed and permanent** — it can't be dismissed.

### D61. Hard-match flags (21 Dec 2026)
Candidates are compared with every employee's phone, personal and work email, emergency-contact phone and login email. Phones match on the last 10 digits, emails case-insensitively. **Never on surnames.** The spec also asks for address; `Employee` has no address field, so address matching is not possible (question 21). A match creates an OPEN possible conflict, which blocks that employee's login from the candidate until management confirms or dismisses it with a note — never the matched person.

### D62. Conflict refusal is server-side, for everyone (21 Dec 2026)
Every evaluate, approve, negotiate or decide action refuses a conflicted person, founders and super admins included: moving stages, scheduling (a conflicted interviewer — *and, after review, a conflicted scheduler: booking an interview moves the candidate on*), interview outcomes, scorecards, offers (create, send, accept), background checks, hire, approvals, and pool-stage changes in the ATS. Once anyone is conflicted on a candidate, management must assign an independent (unconflicted) evaluator before the candidate moves to Shortlisted or beyond.

### D63. Unconflicted approver, and open item 1 (21 Dec 2026)
Approvers are worked out at decision time: the holders of the right grant for the company, minus anyone conflicted and the requester. Management approvals go to CEO and Management holders, so a conflicted MD (CEO grant) is replaced by another Management holder. With nobody left, the approval stays **blocked** — pending, undecidable — and the requester is told. Spec open item 1 is built with that default (question 1).

### D64. Blind scorecards (21 Dec 2026)
Each interviewer submits one scorecard per interview (five criteria 1–5, overall, recommendation; append-only). Until they have submitted, they can't see other interviewers' scores for that candidate; the ATS's own free rating and feedback fields are hidden in the same way and can't be written while the switch is on (the scorecard replaces them). *After review:* the ATS's outcome dialog shows only the status while the switch is on, and a rating or feedback saved before the switch went on no longer blocks a status change — only a new or changed one is refused.

### D65. Bench (21 Dec 2026)
A bench role (for example "Banquet steward") has a target count and optionally a company. The hiring team adds pre-screened candidates — the person adding them must have declared and be unconflicted, as for any evaluation; removal needs a reason and is kept. A LAUNCH requisition names its bench role and shortlists from it.

### D66. Candidates contacted (21 Dec 2026)
The end-of-day report's optional "candidates contacted" = distinct candidates the writer added, moved, interviewed or made an offer to that IST day (meaningful stage events with the writer as actor). Shown only when the recruitment switch is on (completes D45).

### D67. Guards version 5 (21 Dec 2026)
`GUARDS_VERSION` 5 adds the recruitment triggers (see DATA_MODEL). The five-minute tick installs them before the recruitment step. Rolling back sets the stored version to 4.

## Phase 4 — independent review fixes (21 Dec 2026)

Two independent reviews of commit 7b2e431d found 5 serious, 7 medium and 7 low issues; all are fixed. The entries below record the choices made.

### D68. Escalation looks back one year at most (21 Dec 2026)
`escalationReached` counts working minutes from no earlier than 366 days before now (`ESCALATION_SCAN_DAYS`). Every threshold is a few working days, so a delay older than that has reached every level; counting from years back used to hit the calendar's 4,000-day limit and stop the whole recruitment step. Each flag's escalation also runs in its own try/catch, so one bad row can't stop the rest.

### D69. HR-attributable lateness (21 Dec 2026)
HR's share of a missed deadline = the lateness minus management time lost **while HR's clock ran**:
- the requisition-decision clock is left out — it runs before the hiring clock starts, and the deadlines are counted from approval anyway;
- each clock counts only from the hiring clock's start (`clockStartAt`);
- time on hold is left out (the deadlines already moved by it, D56);
- only management clocks count (D70); overlapping clocks count once.
Example: band A with a 48-hour decision delay, HR one day late → one day is HR's (it was zero before).

### D70. Which clocks are management time (21 Dec 2026)
A clock is management time when nobody owns it (the requisition decision), or when its owner holds CEO, Management or Department Head for the company and is not the requisition's owner. Feedback or interview-slot clocks owed by HR or a recruiter don't excuse HR. The requisition page still lists every clock, marked management or not; only management clocks feed "management time lost".

### D71. Department heads by department (21 Dec 2026)
A department-head approval goes to `DEPARTMENT_HEAD` grants **for the position's department** (company-wide or in that company). A grant with no department makes nobody head of every department. The ATS stores the department as free text, matched to an active `Department` by id or by name (case ignored); no match means no head, so management approves (question 29).

### D72. Requisition status moves and DB-stamped times (21 Dec 2026)
The database allows only the lifecycle moves (`allowedStatusMove` mirrors them):
- raised → approved or cancelled;
- running → a later running step, on hold, filled or cancelled;
- on hold → a running step or cancelled;
- filled and cancelled are final.
A jump such as Sourcing → Raised, which used to stop the flags quietly, is refused.

At approval the database checks three things: the clock starts at approval (within 10 minutes of the database's time) or at the signing date; the deadlines are in order after it; and they fall within 400 days. The approval time was already stamped by the database.

Management clocks: the database stamps the start and keeps the length the app asks for (1–720 hours), so a clock can't be back-dated.

Deriving the deadlines inside the trigger was considered and not done: the band table is versioned in the app, and the trigger would need its own copy. The sanity checks above bound what the app can write.

### D73. Offers sit inside a running hiring process (21 Dec 2026)
With the switch on, an offer can be created, released (Sent) or accepted, and its approvals requested, only when all of these hold:
- it names a job opening the candidate has applied to;
- that opening has a running requisition (approved, not on hold, filled or cancelled);
- the candidate is at Shortlisted or later and hasn't exited;
- an independent evaluator is in place when anyone is conflicted.
So an offer can't borrow another opening's higher band top to avoid the above-band approval.

Consequence: offers on openings without a requisition are refused while the switch is on (question 27).

### D74. Hiring only from an accepted offer (21 Dec 2026)
With the switch on, hiring ("Create employee") needs two things:
- an application at Offer accepted or Joining confirmed (reachable only through an accepted offer, D58), with that offer accepted;
- the D73 frame, plus the decider's fair-hiring check.

The pool stages Offered and Hired can no longer be picked by hand; they follow the offer and the hire. A candidate whose offer was accepted before the switch went on can't be hired through the CRM while it is on (question 28).

### D75. Company scoping and pay visibility (21 Dec 2026)
- The candidate HR panel and declarations need the CRM's own `recruit:read` or a company-wide recruitment grant for the candidate's company. The CRM's ATS is single-company, so its permission stays company-wide. A grant elsewhere, or a department-only grant, isn't enough.
- The bench lists roles only for companies the person reads. A role is changed by management or the HR head for its own company, and "every company" needs an unscoped grant.
- The "needs an evaluator" list shows only candidates of companies the person manages.

Spec 2.1 says salaries need their own permission. In the HR panel and on My part in hiring, an offer's CTC and band top show only to:
- the CRM's `hr:payroll` permission;
- CEO, Management or HR Head for the company;
- people taking part in that offer (who drafted it, who asked for or decided its approvals, and its approvers).

The ATS's own offer list is unchanged (its `recruit:read` users already saw pay); question 30.

### D76. My part in hiring (21 Dec 2026)
`/hr-ops/recruitment/my-part` lists, for the signed-in person, three kinds of item:
- pending approvals they may decide;
- interviews they owe a scorecard for;
- candidates they are the independent evaluator for.

Each candidate card asks for the declaration first (and again at the offer stage), then shows the blind scorecard and the approve/reject controls.

It needs no ATS access, so department heads and managers can take part. Approval, evaluator and feedback messages now link there; My Work shows the count. `declareRelationship` accepts anyone taking part (approver, interviewer or evaluator), as well as readers.

### D77. Clocks close with their requisition; nothing runs on hold (21 Dec 2026)
- When a requisition is filled, cancelled or declined, its open clocks get `closedAt` (stamped by the database), a closed state distinct from met. Lost time is measured to `closedAt`.
- No clock starts while a requisition is on hold or closed, except the decision clock while it is raised. Clock reminders skip held or closed requisitions, and the queue drops them as stale.
- Deadline lateness stops at the close or at the start of a hold.

### D78. Conflicted managers stay out (21 Dec 2026)
A manager conflicted on a candidate can't do three things for them:
- review possible conflicts;
- assign an independent evaluator;
- revoke one.
These items are hidden from that person's queue, and the server refuses them.

### D79. Smaller review fixes (21 Dec 2026)
- **Delay explanations** — only the requisition's owner explains a delay (D53 said so; the server had allowed the whole hiring team).
- **Approval map** — offer approvals are read oldest first, so the latest decision per kind wins.
- **Offer letter** — while the switch is on and the offer is a draft, the letter is marked as a draft (banner and stamp) until its offer-letter approval is in. HR can still preview it.
- **Stage menu** — the HR panel's stage menu no longer offers Offer released, Offer accepted, Joining confirmed or Joined, and explains why.
- **Hold and Cancel** — the requisition page shows them to any manager, the raiser included, as the server allows. Approve and decline stay hidden from the raiser.
- **First offer** — the offer-stage declaration appears once the person has declared for evaluation or an application is at Shortlisted or later, so the first offer can be made (it used to appear only after an offer existed).


## Phase 5: quality of hire, scorecard, integrity (21 Dec 2026)

Spec sections 6.4, 8 and 9. D80–D106 are the gaps in the spec and the defaults built; D107–D115 are how stage 2 wired them. Owner questions 31–36 (ROADMAP) ask about the ones that are a judgement call.

### D80. Half points are inclusive
"Half points within 10 percentage points of target" includes the edge: 75% on an 85% target is half. Lower-is-better limits are inclusive too (at most 5 interviews per offer, at most 6% attrition, exactly 1 payroll correction). Comparisons use the counts, not rounded percentages. Owner question 36.

### D81. A two-part KPI with one part unmeasured
The measured part carries the whole KPI's points. Points spread to other KPIs only when a whole KPI has no data (spec 8.3). Owner question 36.

### D82. KPIs 10, 12 and 13 have no labelled parts
KPIs 10 and 12 are one ratio over all their items together. KPI 13 is pass/fail across every report. The half-and-half split applies only to labelled parts (a)/(b).

### D83. Which month a record counts in
- A deadline counts in the month it falls in after excluded time is added; the deadline moves only as far as that time was needed. Each record counts once.
- Outcomes (offers decided, joins) count in the month decided.
- Mid-month, records not yet due are "pending", never missed.

### D84. Which time is taken off the clock
- Management clock spans, by D69 (`managementLostSpans` in recruitment.ts, tested to agree with `hrAttributableLateMinutes`).
- Confirmed external dependencies (`HrTaskExclusion`).
- Approved leave, for HR-owned working deadlines only — not calendar-day hiring deadlines or statutory dates.

Overlaps count once. Every exclusion is listed with its record and who confirmed it.

### D85. KPI 2 (quality of hire)
Leaving before day 90 is a miss. Still employed with no day-90 review yet is left out and listed (KPI 10 counts the missing review). Fewer than 3 hires reaching day 90 in the month → this month plus the two before.

### D86. KPI 3b with no offers
Not measured (interviews per offer is undefined); part (a) carries KPI 3.

### D87. KPI 4
4a: offers decided in the month, accepted vs declined, the first decision per application; undecided offers wait. 4b: acceptances resolved in the month, joined vs failed to join.

### D88. KPI 1 counts requisitions
One per requisition, met when its positions joined (`joinedAt`, D57). Owner question 31: count heads instead?

### D89. KPI 6 (statutory)
A notice or penalty received in the month fails the KPI. A filing counts as filed only with proof (the database refuses otherwise). No time is excluded. Measured when a filing fell due or a notice arrived.

### D90. KPI 7b (payroll corrections)
Measured only in a month with a payroll run. Corrections are rows (`HrPayrollCorrection`, no amounts) so each one opens.

### D91. KPI 9 (KRA closure)
Employees active for the whole KRA month in the companies covered. Done = a submitted `KraScorecard` (sales roles) or an `HrKraDocument` for that month, whichever came first. Due the 5th at 19:00 IST. Owner question 32: does an uploaded document count as "scored"?

### D92. KPI 11 (attrition)
Resignations ÷ the average of opening and closing headcount × 100. An exit with no recorded type counts as voluntary until HR records it, so leaving it blank never helps. Exit interviews are required for resignations only.

### D93. KPI 12 (grievances)
POSH complaints are never loaded, counted or mentioned, not even as a count. 7 working days. A disciplinary action is "documented" when its outcome note exists.

### D94. KPI 13 (reports)
From the checklist items `s-hiring-tracker` and `s-monthly-report`. Done late, missed, or open past due fails. A week with no item due has nothing to count.

### D95. Whose scorecard
Each HR Head grant holder with an employee record, over the companies their grant covers, with a per-company breakdown. HR Executives are not scored. Owner question 33.

### D96. Rounding
The score has one decimal; the rating is taken from the rounded score (what you see is what is rated).

### D97. Shadow months
Every month is shadow (calculated, shown, no rating; management sees what the rating would be) until management sets `scorecard.firstLivePeriod`. That makes the shadow period at least one month and never ends it automatically. Owner question 35.

### D98. Minimum sample
1 record per part by default, set per part in the scorecard version. KPI 2 keeps its own 3-hire rule.

### D99. Integrity and disputes in the score
Only CONFIRMED flags change anything: a met record named in one counts as not met. An UPHELD dispute takes the record out. Either makes a new snapshot revision; the old one stays.

### D100. Integrity detectors
- Bulk updates: only finished bursts, keyed by their first event; system jobs ignored.
- Extensions: approved ones; a new flag at each further one (HIGH from 3).
- Reopens: moves to REOPENED.
- Stalled recruitment: running requisitions only, keyed by the last activity.
- End-of-day mismatches and refused changes: scanned the next day, grouped per report or per person per day. A refused change to a time the server stamps is HIGH; a single ordinary refusal is LOW.
- Undeclared links: an undismissed hard match where the person declared no relationship or acted without declaring (HIGH if they acted).

### D101. Who sees a flag
Management and the CEO review. The person concerned sees flags about them and adds one explanation, but never reviews their own (server and database). Auditors read only. Wording is neutral; a unit test rejects judgement words.

### D102. Review milestones
Days 7, 15, 30, 60, 90, 180 after joining, due 23:59 IST (as D50). No reporting manager → management. Milestones already past when reviews were first switched on are skipped (`reviews.startedAt`). Nothing is scheduled after an exit. The new employee's own feedback at days 30 and 90. Probation choices (confirm, extend, do not confirm) only from day 90.

### D103. KPI 10 "documented"
A review due in the month counts if submitted by the end of that month. The review is the manager's to write and HR's to make happen.

### D104. "CRM compliance" (spec 8.2)
The share of the person's open HR tasks and running requisitions touched within 3 working days.

### D105. The KRA engine is not reused
`src/lib/kra/scoring.ts` has a payout; the HR scorecard must not (spec 0.3, D14).

### D106. Hire → employee link
`HrHireLink` (one per employee, append-only), written when an employee is created from a candidate and backfilled each sweep from the ATS's existing "recruitment candidate <id>" note. Email or name matching is never used for KPIs.

### D107. One snapshot row per person, month and revision
The per-company results are stored in the row's `breakdown`, not as rows of their own. A snapshot keeps its exact inputs (`inputs`: the facts, the confirmed flags and upheld disputes applied, the shadow flag, the companies and the `asOf` moment), its result, the breakdown and the discipline indicators. Unique on (person, month, revision); append-only.

### D108. The monthly job, the live month and the AC 12 check
- On the snapshot day (default 3rd, 06:00 IST, `scorecard.snapshotDay`) the tick stores last month's revision 1 for each person. A second run creates nothing (unique key).
- The running month is scored live on the page and never stored.
- "Recalculate and compare" scores the snapshot again two ways: from its stored inputs (must always match) and from the source records reloaded as of the same moment (matches unless a record changed since). Both are shown.
- A revision is built from the latest revision's stored facts with the disputes and confirmed flags as they are now; the scorecard version stays the one it was scored with.

### D109. KPI 7a reads the checklist
Payroll inputs are the checklist item `s-payroll-inputs` (spec 13 makes payroll items checklist tasks). No separate submission table.

### D110. Record ids for expected records
A fact with no row of its own (a joiner's file, a KRA due, a headcount entry, a missing report) has the id `<rowId>@<what>`, typed as the row it hangs on (usually Employee). It stays unique across KPIs, so a dispute names exactly one record, and still opens its row.

### D111. Disputes and explanations
Only the person scored raises them, against a snapshot. A dispute names one record the month counted; an explanation names a KPI and is kept beside the score (`NOTED`, no decision). Management other than the person decides a dispute once, with a note (server and database). An upheld dispute carries into every later revision of that month.

### D112. The records HR keeps by hand
- Statutory filings: due date fixed; marked filed once, with proof; then locked. Notices and penalties: append-only.
- Payroll corrections: the payroll permission (`hr:payroll`), or the HR head or management.
- Grievances: CEO, management and the HR head. POSH: the Internal Committee only; listed to nobody else and never read by the scorecard. Raised at the database's time, due 7 working days later on the default HR calendar; what was raised never changes; closed once with an outcome. The audit trail records the type, never the text.
- Exit type: recorded once; management may correct it once, with a note.
- Probation: end date, then one decision recorded by management or the HR head. The scorecard never makes it.

### D113. Messages
Through the outbox, title and link only — never a score or rating.
- Scorecard ready: the person and management.
- Reviews: the owner when due (management when none), escalated per the approval rules; the new employee asked for feedback at days 30 and 90.
- Integrity: HIGH flags to management at once, the rest in the daily digest; the person concerned told a record needs review.
- Disputes: management when raised, the person when decided.

Reminders stop once a review is submitted, a flag reviewed or a dispute decided.

### D114. Settings are versioned and audited
Points, targets, half limits, samples and rating bands are a new `HrScorecardVersion` from a chosen month; versions are never edited. The first live month, snapshot day, indicator levels, integrity thresholds and the quality-of-hire sample are setting rows whose version increments on each change, each change audited with a reason.

### D115. Switches
`hire_reviews`, `scorecard` and `integrity`, off by default. The hire link is written when any of recruitment, reviews or scorecard is on; reviews are scheduled only with `hire_reviews`. A confirmed flag revises scorecards only while `scorecard` is on.

## Phase 5 review fixes (21 Dec 2026)

Two independent reviews of commit 9e9549a1, plus four items from the Phase 7 security review (S-2, S-4, S-6, S-7). D110 and D111 are amended by D118; D112 by D121, D124 and D125.

### D116. A review for someone who has left is not owed (review D1)
A day-30/60/90 review whose due time is on or after the employee's exit date, or whose employee record is deleted, is left out of KPI 10 whether or not it was submitted. It is listed under the KPI as excluded, "Left before day N" (`omit` on the fact; `quality-of-hire.ts:kpi10Facts`). Reminders stop for it too (`hire-reviews.ts`).

### D117. Time off counts only inside the deadline's own window (review D2)
Every deadline fact carries `windowStart`: the join day for a joiner's file, the month end for a KRA, `raisedAt` for a grievance, `assignedAt` for a disciplinary task, the requisition's clock start for KPI 1 and 3a. `excludedMinutes` clips each excluded span to start no earlier than it, and the loader no longer reaches back 60 days for leave. Reproduced and fixed: leave on 5–10 October no longer moves a 5 December KRA deadline to 10 December. Facts without a window (snapshots stored before this) keep the old behaviour, so they recalculate unchanged.

### D118. Each fact has its own id; disputes and flags apply per KPI and per person (review D3)
- A requisition gives two facts: `<reqId>@join` (KPI 1, and KPI 5b for launch roles) and `<reqId>@shortlist` (KPI 3a). Extends D110.
- A dispute applies to the KPI it was raised under and the fact it names (`kpiKey` + `recordId`). Disputes stored without a KPI apply as before.
- A confirmed flag applies only to the KPIs its kind is about (`FLAG_KPI_SCOPE` in `scorecard.ts`), and matches a fact by its id or its row id:
  - `BULK_UPDATE`: every KPI.
  - `UNDECLARED_LINK`: KPI 4 only.
  - `CLOSED_RECORD_EDIT_ATTEMPT`, `DUPLICATE_TASK`, `REPEATED_EXTENSIONS`, `REPEATED_REOPEN`, `RECRUITMENT_NO_PROGRESS`, `EOD_MISMATCH`: none. They are reviewed and recorded but never change a score. "No progress" on a requisition is already scored by its deadline; counting it again would turn a position filled on time into a miss.
  Owner question 38.
- A flag changes only the scorecard of the person it is about (`subjectUserId` or `subjectEmployeeId`). A confirmed flag about someone else's action never revises the HR Head's score. Kinds that score nothing are not stored in a snapshot's inputs, so confirming one makes no revision.
- A record a confirmed flag changed is listed as excluded "INTEGRITY_CONFIRMED", still counted, with a link to the flag.

### D119. A requisition on hold is not missed (review D4)
While a requisition is on hold, an exclusion runs from `heldAt` to as-of (`ON_HOLD`). Its deadlines are "not yet due" while held, and move by the held time when it resumes, as before.

### D120. Any exit after an offer counts (review D5)
KPI 4 reads every stage event with an exit, in time order, one decision per application. (a) After an offer is released, the first of "offer accepted" or any exit (declined, withdrew, no-show, rejected) decides it. (b) After acceptance, the first of "joined" or any exit counts as joined or failed to join. `scorecard-data.ts:offerOutcomes`.

### D121. The HR Head's own entries wait for management (review D7, access A7, security S-3)
Approach chosen: management confirmation, not an integrity flag. A flag would let the entry count until someone reviews it.
- Three nullable or defaulted columns each on `HrGrievance`, `HrStatutoryFiling` and `HrExitDetail`: `needsConfirmation`, `confirmedById`, `confirmedAt`.
- `needsConfirmation` is set when an HR Head records:
  - a disciplinary entry (DISCIPLINE vs GENERAL takes it off KPI 12's 7-day clock);
  - an involuntary exit (takes it out of voluntary attrition);
  - a typed filing due date.
- Until confirmed:
  - a disciplinary entry counts as a grievance on the 7-day clock;
  - an involuntary exit counts as voluntary;
  - a filing with a typed date is left out of KPI 6 as "Awaiting confirmation".
- Management confirms on the records page (`confirmHrRecord`). The confirmer is not the recorder and holds no HR Head grant for the company.
- Database guard v7: the flag never changes; it is confirmed once, only when needed, and never by the recorder.
- Filing due dates come from the type and month where the law fixes them: PF and ESI on the 15th, PT (Karnataka) on the 20th of the next month (`statutory.ts`). LWF and S&E are typed. Owner question 37.
- A notice or penalty can't be recorded for a month that already has a scorecard snapshot. Correcting a closed month goes through a dispute.

### D122. A bulk-change burst is flagged once (review D6)
The five-minute scan drops a found BULK_UPDATE flag that shares any change event with a BULK_UPDATE flag already raised for the same person in the last two days (`integrity.ts:dropRepeatedBursts`). Before this, the same burst came back with a new key as its oldest events slid out of the six-hour window. View logs (D129) are not changes and are never counted.

### D123. Flags and disputes in a fixed order (review D8)
Confirmed flags and upheld disputes are loaded and scored in id order, so a revision is made only when something really changed.

### D124. A grievance about the viewer is hidden from them (review A1, security S-1)
The records page and `closeGrievance` skip any grievance whose `aboutEmployeeId` is the viewer's own employee, POSH committee members included (`access.ts:canSeeGrievanceRow`). The scorecard never counts a grievance about the HR Head in their own KPI 12.

### D125. Nobody decides their own probation (review A2, security S-1/S-3)
`decideProbation` and `setProbationEnd` refuse the employee themself and anyone whose reporting chain leads up to the employee (`canDecideProbation`). The database guard (v7) does the same check, walking up from the decider's employee record, at most 25 levels.

### D126. The person a flag is about can always see it (review A3)
- Flags are listed to their subject by login or by employee record.
- The review is refused to the subject on either id, so an HR Head who also holds Management can't review a flag that would revise their own scorecard.
- The scorecard's "changed by integrity findings" line and each changed record link to the flag.

### D127. Scorecard access across companies (review A4)
A viewer who holds management or auditor for any company the scorecard covers may view it. If they hold only some of those companies, they see:
- the score worked out again from the same inputs limited to their companies;
- those companies' breakdown;
- disputes on those records only.
Operating-discipline indicators are left out for them. Recalculate-and-compare needs every covered company.

### D128. Every counted record opens exactly (review A5)
- Records kept on the records page open it filtered to that id (`/hr-ops/records?ids=`): filings, notices, payroll corrections and grievances.
- Types with no page of their own resolve through `/hr-ops/open`, after an access check: stage events, clocks, bench roles and entries, journey tasks, exit interviews, payroll runs, KRA documents, task exclusions and extensions, checklist items, leave.
- `/hr-ops/integrity?flag=` shows that flag whatever its status.
- The records page shows filings, exits and probation read-only to readers such as the Auditor.

### D129. Views of confidential records are logged (review A6, security S-2)
One helper, `logConfidentialView`, writes an `HrOpsAuditEvent` with action `VIEWED`, ids only and never text. It is called from:
- the records page's grievance rows;
- `getScorecard`;
- `getHireReview`;
- `getCandidateHrPanel`;
- `getHrTaskAttachment`;
- `getChecklistAttachment`;
- `getFilingProof`.
These rows are not deduplicated per day. One row per view keeps the trail exact; volume is small.

### D130. Screens match the server (review A8)
- Management reads and saves scorecard settings while the scorecard switch is still off, so they can review them before switch-on.
- "Take snapshot" shows exactly when the server allows it: management for the subject's company, never the subject.
- Probation buttons show only to those who may decide.

### D131. A new HR Head's own hire is not in their scorecard (review A9)
The subject's own employee record is left out of hire links, the day-90 facts (KPI 2), the reviews (KPI 10) and inductions.

### D132. Filing proof is checked and can be opened (security S-4)
- `markFilingFiled` takes the file in the evidence format and checks it with `checkEvidence`: PDF, JPEG, PNG or WebP, with the declared type matching the bytes.
- `getFilingProof` serves it to `canRecordHrFacts` holders and the Auditor, logs the view, and opens through `openEvidence`.

### D133. The five-minute job installs new guards first (security S-6)
`runHrOpsTick` calls `ensureHrOpsGuards` before any step. This is cheap when the stored version matches.

### D134. Department Heads raise and read their own department's requisitions (security S-7)
- The requisition's department is its job opening's department, matched to a `Department` by id or name.
- It is part of the scope for `canRaiseRequisition` and `requisitionAccess`.
- The list includes department-scoped companies, then keeps only the rows `requisitionAccess` allows.
- Candidate records stay company-wide (D75).

### D135. A switched-off module's queued messages are skipped (addendum)
The drain maps each message to its module from what it is about (`outbox.ts:deliveryModule`). If that module's switch is off, the message is marked `SKIPPED` ("The … switch is off") and kept, not deleted. Digests belong to no single module and are unaffected.

## Phase 6: dashboards and reports (21 Dec 2026)

Spec 10 and 11, AC 13 and AC 17. Behind the `dashboards` and `reports` switches, both off by default. One metric registry (`src/lib/hr-ops/dashboards.ts`) computes every number from facts the viewer may see; each number carries the ids of the records it counted, so the same list opens from a dashboard tile, a drill-down page, a report row and a CSV.

### D136. "Completed" counts by completion date
Dashboard "completed" and "completed on time" count by the date the task was completed. The scorecard indicator counts by the month the deadline falls in (D83). Both show their definition.

### D137. Point-in-time and flow figures
- Point-in-time figures describe the records as of the moment the page loads and have no previous-period figure: pending, overdue, due today, awaiting approval, without updates, blocked, CRM compliance, open positions, days open, overdue positions, stuck, decisions overdue, activity today.
- Flow figures compare with the previous period of the same kind.
- All tiles on one page use one "as of", so they agree.

### D138. Daily checklist completion
Daily items done on time (auto-done counts) ÷ daily items whose deadline has passed in the period. Items not yet due are listed as "not yet due" and not counted.

### D139. "Without updates"
Uses the D104 freshness rule: 3 working days on the person's calendar. The attention rule for Critical and High tasks uses 1 working day.

### D140. The recruitment funnel
Counts distinct applications, by the date an application first reached the stage. "Sourced" counts distinct candidates added. Pool moves and edits never count.

### D141. Interviews
Scheduled = interviews booked in the period, whatever their later status. Conducted = interview-held events. No-shows = applications exited as No-show.

### D142. Time to hire
Calendar days from the requisition's clock start (approval) to Joined, per joiner. Joiners with no requisition are listed apart and not averaged.

### D143. Cost per hire
- Recruitment costs recorded in the period ÷ joiners in the period. With no joiners there is no value (not 0).
- Costs come from the new `HrRecruitmentCost` record, never from salaries or offer amounts.
- Only CEO, Management, HR Head and Auditor see it (owner question 43).

### D144. Stuck candidates
A candidate is "stuck" after 7 calendar days in one pre-join stage (setting `dashboards.settings.stuckAfterDays`).

### D145. Headcount
Derived from joining and exit dates at 00:00 IST on the period boundaries, not from today's status, so a past period can be recomputed and periods compare.

### D146. An exit with no type
Counts as a resignation (D92) and is shown as "type not recorded".

### D147. Who sees the attention panel
CEO and Management; Auditors read it without actions. The HR Head sees their own work on the dashboards but not the panel, which mostly concerns HR's own work (owner question 41).

### D148. One item per record, ranked
One attention item per record. The first rule in the spec 10.3 order wins; the others are listed on the item. Ranking: impact, then age, then rule order, then id. Performance items are never merged.

### D149. Attention thresholds
Defaults (`ATTENTION_DEFAULTS`, editable by management on the attention page, audited; owner question 45):
- Critical overdue: Critical priority past its deadline, or any priority overdue by the CEO escalation step, 3 working days.
- High priority with no update: 1 working day.
- Repeatedly postponed: 2 approved extensions (High from 4).
- Missing end-of-day reports and incomplete checklists: 7-day look-back.
- Attendance corrections waiting: 24 hours.
- Declining recruitment quality: 10 points, at least 5 hires on each side.
- Scorecard deterioration: 10 points.

### D150. Grievances, POSH, conflicts and own scores
- Grievance items show a code only (`G-` and the last six characters of the id), never the summary.
- POSH and restricted items go only to POSH committee members.
- An item is never shown to the person it is about, filtered in the loader and again in the pure layer.
- A conflict item is never shown to the matched person.
- A viewer's own scorecard never appears in their panel.

### D151. Candidate lists need a company-wide hiring grant
A department head sees hiring counts for their department but cannot open the candidate list (D75). The drill-down says "Counts only for your role".

### D152. "Repeated process exceptions"
The spec's "Repeated process violations" report is titled "Repeated process exceptions". Spec 9 requires neutral wording, and `isNeutral` rejects "violat*".

### D153. Excel and PDF
CSV in UTF-8 with a BOM and CRLF, which Excel opens directly. Text cells that would run as formulas get a leading apostrophe; numbers stay numbers. Print uses the browser's print (save as PDF). No new dependency (owner question 42).

### D154. Deliveries are a title and a link
A scheduled delivery carries the report's title and a link only. The link builds the report for whoever opens it, with their permissions at that moment, so a message never shows more than the reader may see.

### D155. Default schedules
Seeded once, when the first tick with `reports` on finds no schedule (owner question 44):
- Daily HR activity, 19:45 working days, to CEO and Management: on.
- Daily pending and overdue, 10:15 working days, to HR Head and Management: on.
- Weekly HR performance, Monday 11:00, to CEO, Management, HR Head: on.
- Weekly recruitment, Monday 11:00, to HR Head, Recruiter, Management: on.
- Monthly HR management, the 3rd at 11:00, to CEO and Management: on.
- The six other monthly reports, the 3rd at 11:00: off until management switches them on.

Daily reports skip non-working days. Weekly and monthly runs move forward to the next working day, never earlier.

Seeding adds only missing reports, never overwrites an edited schedule, and takes a database lock, so a page view and a tick at once never seed twice (schedules are never deleted, so a duplicate would deliver twice for good).

### D156. Which period a run covers
A daily report covers the run's own day. Weekly and monthly reports cover the last complete ISO week or calendar month.

### D157. Report-only figures share the registry
People, repeated-exception and flag figures live in the same metric registry, so a number means the same on a dashboard and in a report (spec 10.5).

### D158. The run log stores values and ids
`HrReportRun.digest` stores the "as of" and, per figure, its value and sorted record ids (`type:id`), not rendered rows with names. AC 13 can be re-checked later by rebuilding from the same "as of", without a second copy of personal detail.

### D159. Declining recruitment quality
Compares the last 3 calendar months of day-90 dates (including the current month) with the 3 before, and needs at least 5 hires in each.

### D160. Custom ranges
The previous period of a custom range is the same number of days immediately before it. A custom range is at most 400 days.

### D161. Scorecard KPIs in monthly reports
Monthly reports show the scorecard's KPI parts from the engine (`scoreScorecard`) for the first HR Head subject covering the viewer's companies. KPI 12 (grievance and discipline) is shown only to CEO, Management and HR Head.

### D162. No backfill
A run more than 24 hours late is skipped and shows as missing in the run history. Management can save a run by hand from the report page.

### D163. Attention actions open the record's own page
"Approve", "Reassign", "Comment" and "Escalate" on an attention item link to the record's page (task, approvals centre, requisition, candidate), where the existing server-checked actions are. Phase 6 adds no new write path to Phase 1–5 records.

### D164. Scheduled runs are built for a system viewer
Each scheduled run is built for `system:hr-reports` with a CEO grant scoped to the schedule's company (all companies when it has none), so the stored digest is what that company's management would see. Recipients are the live holders of the schedule's roles for that company (not department- or location-scoped) plus named active users.

### D165. A run that does not reconcile sends nothing
A scheduled run whose report fails `reconcileReport` is stored as `FAILED` with its errors, sends nothing, and alerts admins through `reportSystemFailure`. Two ticks at once store one run (`@@unique([scheduleId, rangeKind, rangeKey])`) and one delivery per recipient and channel (the outbox dedupe key).

### D166. In-app first; email only by choice
Seeded schedules deliver in the app only until owner question 47 is answered. When management adds email, it goes through the outbox like Phases 2–3: logged (`SANDBOXED`) outside production, and live only with `HR_OPS_OUTBOUND_LIVE=1` and the `outbound` switch. Report deliveries belong to the `reports` module, so switching it off skips them (D135).

### D167. "Decisions overdue" leaves out grievances and conflicts
Grievance confirmations and conflict reviews are not counted in "Decisions overdue", so they never reach the person concerned or the matched person through it. They have their own attention rules (D150).

### D168. Stuck candidates only on running requisitions
"Stuck" applications are loaded only for requisitions that are still running; a closed or cancelled position has nobody to move them.

### D169. Filters live in the address
The default period is the current month. The filter (period, company, department, location, person, priority) lives in the address as ids only, never a name, so every view can be bookmarked and every drill-down carries the same filter. A person's saved views (`HrSavedView`) are theirs alone, checked before saving, and not guarded: the owner removes their own.

### D170. Recruitment costs are append-only
- Management and the HR Head record costs for their companies; auditors read; every list is logged by id.
- A mistake is corrected by a reversing row of the opposite amount in the same company; the original stays.
- A cost is reversed once: a database guard and a unique `reversesId` (on this new table) hold even under two clicks at once.

### D171. Views and downloads are logged
- Opening a report logs a view (`HrReport`, key and period); a CSV logs an `EXPORTED` audit event.
- A drill-down into candidates, costs, scorecards or grievances logs the ids opened; the attention panel logs the grievance, scorecard and conflict refs it showed.

### D172. /hr-ops opens the dashboard when it is on
With `dashboards` on, `/hr-ops` is the HR dashboard. With it off, `/hr-ops` still opens the task list, as in Phases 1–5.

## Phase 6 review fixes (22 Dec 2026)

Two independent reviews of commit 15e8c44b. Each entry names its finding (R = scheduler and data, A = access and screens).

### D173. A report that can't be built is retried; a stored run is always announced (R1, R2)
- `FAILED` now means only "did not reconcile with its records". A report that throws while being built is not stored, so the next five-minute tick tries again (until it is 24 hours late, D162). Admins are told once per schedule and period that it "could not be built" (an `HrOpsAuditEvent` `RUN_ALERT` row marks the alert sent).
- When a tick finds the run already stored and `OK`, it calls `announce` again with the stored recipients. The same happens after a P2002 step-aside. The outbox key makes this a no-op when the messages are already queued, so a process stopped between storing and announcing loses nothing.

### D174. A run reports the period of its scheduled day (R3)
A weekly or monthly run that moves past a weekly off or holiday still reports the period counted from its scheduled ("nominal") day, not the day it ran. `nextScheduledRuns` / `lastScheduledRun` return both; `rangeForRun(key, runAt, nominalDay)` counts from the nominal day. Before this fix, a monthly run on the 28th moved from Sunday 28 Feb 2027 to 1 Mar reported February, so January was never reported. A Saturday weekly run moved by a 16 Jan 2027 holiday lost week 1 in the same way.

### D175. An all-company schedule reaches holders in any company (R6)
- A schedule with no company reaches holders of its roles in every company. A company's schedule reaches that company's holders and all-company holders.
- Department- or location-scoped holders are included. The message is only a link, and the report shows each reader only what their grant covers.
- A run with no recipients is stored, and admins are alerted once.

### D176. A past period is built as of its end (R7)
`reportAsOf(range, now)` is now for a current period and the period's last moment for a past one. It is used for scheduled runs and for a report opened for a past period. So "due today" and "recruitment activity today" in a daily run that ran after midnight describe its own day.

### D177. One exit rule for KPI 11 and the attrition report (R5, spec 10.5)
`classifyExit` in `scorecard.ts` reads the latest offboarding journey's exit detail. An exit is voluntary unless recorded `INVOLUNTARY` (D92). An `INVOLUNTARY` that the HR Head recorded counts only once management confirms it (D121). Both the scorecard and the dashboards' people facts call it.

### D178. Requisition facts carry their owner's employee (A1)
- Facts known only by a User id get the owner's Employee id from the employee record linked to that user: requisitions, recruitment events, interviews, applications, delay flags and costs (`fillOwnerEmployees`).
- The individual view's drill links carry both ids.
- As a result, the person filter, the individual tile and its drill-down count the same records.

### D179. One reading of the filter in the address (R8)
- `parseFilterDims` in `dashboards.ts` is the only reader of company, department, location, person and priority. Both `parseFilterQuery` (dashboards) and `parseDrillQuery` (drill-down) use it.
- Locations may hold spaces, commas, full stops, apostrophes and hyphens.
- The filter bar has a Location selector, listing the locations on the records the viewer can see.

### D180. Counts only means counts only (A6)
A viewer who may see a figure but not open its records (a department head and candidates, D151) gets placeholders in place of the refs, groups and samples (`countsOnly`, `recruitmentForViewer`). The same applies to the by-source table. Names and ids never leave the server. The same rule applies to the HR dashboard and the individual view.

### D181. Views are logged by record, by kind (A3, spec 2.1)
`logRefViews` writes one view-log row per record type, so a drill-down that lists several kinds no longer logs everything under the first record's type. It covers:
- the by-source candidates on the recruitment dashboard;
- the grievance, conflict and scorecard refs in the HR home's attention items;
- the confidential rows of an opened report's tables, in addition to the key and period.

### D182. A drill-down opens under either switch (A2)
The reports link their figures to `/hr-ops/metrics`, so the drill-down and its CSV work when `dashboards` or `reports` is on. On that page:
- links to switched-off pages are hidden;
- cost records link to the costs page only while `reports` is on.

### D183. Thresholds: management may set them before switch-on (A10, as D130)
- `getDashboardSettings`: while `dashboards` is off, only management (`canAdministerHrOps`) reads the thresholds. When it is on, the HR Head and auditors read them too.
- `saveDashboardSettings` needs the switch or an administrator. Only administrators save, so in practice management saves at any time, as D130 does for scorecard settings.

### D184. No button without an action behind it (A4)
- **Removed:** "Escalate" (nothing escalated in place) and Reassign on a grievance (no reassign action exists). Comment and Reassign remain only on task items, whose page has both.
- **Approve or decline** goes where the decision is made:
  - checklists → `/hr-ops/checklists`;
  - recruitment approvals, requisitions and conflicts → `/hr-ops/recruitment/approvals`;
  - exit and filing confirmations → `/hr-ops/records`.
- Any other item offers Open.
- In-place escalation and grievance reassignment are a spec gap (PROGRESS).

### D185. A recruitment cost has a real date (A8)
`incurredOn` must be a real calendar day (`isDayKey`), not earlier than 1 Jan 2020 (`COST_EARLIEST_DAY`), and not later than today (IST).

### D186. A schedule sends a report only to roles that can open it (A9)
- `saveSchedule` refuses recipient roles outside the report's audience and names them (`checkRecipientRoles`).
- The editor offers only the audience's roles. A role already saved outside it is still listed, marked, so it can be removed.
- Every default schedule is within its audience (unit test).

### D187. A reversal moves nothing (R10)
The recruitment-cost guard also requires a reversal to keep the original's `incurredOn`, `requisitionId` and `kind`, compared null-safely. Report keys are checked against the eleven own keys (`z.enum(REPORT_KEYS)`, `isReportKey` via `Object.hasOwn`), so `constructor` or `__proto__` is refused rather than looked up (A7). Guards version 9.

### D188. /hr-ops is never a dead end (A5, amends D172)
- With `dashboards` on, `/hr-ops` opens the HR dashboard only for those who read it (`canSeeHrDashboard`): HR read roles, or managers for their team. Everyone else, such as HR executives and recruiters, lands on `/hr-ops/tasks` as before.
- "My HR view" (`/hr-ops/me`) is in the employee "My HR" menu, which needs no permission. `/hr-ops` is not `hr:read`-gated: the middleware lets internal users in, and the page checks HR-ops grants. So staff without `hr:read` can now reach their own view.

### D189. Management checks finished tasks until a Verifier is named (go-live, amends D11)
Production went live with no Verifier grant. Under D11 a submitted task could then never be completed, and nobody was told (JOURNEY_AUDIT issues 1–3). The management guide already promised the fallback.
- **Rule** (`task-verifier.ts`, `taskVerifiers` / `mayVerifyTask`): a Verifier whose grant covers the task (unscoped, or the task's company, plus department/location if the grant names them) verifies it. While no such Verifier exists, CEO/Management covering the task verify it instead.
- **Never the assignee**, matched by login or employee record, in either role. An assignee who is the only Verifier doesn't count as one, so management checks. The spec bars only the assignee, so the assigner may verify, as before.
- **Hand-over is automatic.** Once a Verifier is granted, management no longer verifies (unless they also hold Verifier). Nothing to switch.
- **One rule everywhere:** the status change (`actor.isVerifier`), the "waiting for verification" message on submit, the approval centre, the task page ("waiting for management…") and the attention panel's approvers all call it. The attention item for an overdue fallback verification says "No Verifier named; management is checking these" and suggests granting the Verifier role.
- Why not grant the MD Verifier and keep D11? It still needs doing (RUNBOOK 2.1), but a missing grant must not strand work. Nobody can grant themselves a role, so the MD may need someone else to grant it.
- Not changed here: the tick's reminders (`engine-runner.ts`) still send management "no verifier assigned" once per submission and send no "waiting for your verification" reminders to them.

### D190. A grievance never reaches the person it is about or their reporting line (security S-1, completes D124)
- **Conflicted** (`lib/hr-ops/grievance-access.ts:grievanceConflict`, on top of `canSeeGrievanceRow`): the viewer is the person it is about (employee record or login); that person is above the viewer in the viewer's reporting line; or the viewer is above that person in theirs. A CEO grant holder for the company is the last level up and is not conflicted by the last rule alone; otherwise a grievance about a member of management, who reports to the CEO, would reach nobody. For POSH there is no CEO exception: the committee has other members.
- **Next level up** (GENERAL and DISCIPLINE): about anyone holding an HR role in the company (HR Head, HR Executive, Recruiter) → Management or the CEO; about a member of Management → the CEO only, not a management peer; about a CEO → another CEO grant holder; about anyone else → the HR Head, Management or the CEO outside the person's line. A grievance naming nobody has no conflict.
- **Hidden and refused.** The records page lists only grievances the viewer may handle. `closeGrievance` and `confirmHrRecord` refuse the rest with a message naming who handles it. The message doesn't say which rule applied, so it never confirms that a grievance is about the viewer. Without the permission, the answer stays "not found".
- **Routed.** `recordGrievance` notifies only those who may handle it (title with the `G-` code and a link, through the HR-ops outbox; email is sandboxed outside production). If nobody may, the CRM admins get an in-app alert (`reportSystemFailure`, code and company only, never the type or text), and the audit row records `handlers: 0`. The records form now has optional "About" and "Raised by" pickers, so the rule has someone to work from. Before this, the form could not name the person.
- **Database guard (v10).** `hr_grievance_guard` refuses a close by the user of the about-employee, by anyone up that person's line (a CEO grant holder for the company excepted, except for POSH), or by anyone who reports to them. It walks at most 25 levels, as D125 does. The next-level rule lives in the app only. Undo: phase-5.down.sql, last section.
- **Not changed here** (owned elsewhere, reported): the attention panel (`server/dashboard-data.ts:loadGrievances`, `dashboards.ts:attentionFacts`) still hides only grievances about the viewer. The HR Head's KPI 12 (`server/scorecard-data.ts:grievanceFacts`) still counts grievances about their own reports, which they can no longer close.

### D191. A Department Head raises a hiring request without an ATS opening (go-live, JOURNEY_AUDIT 4, 5; amends D49, D71, D134)
- **Where.** "Hiring requests" (`/hr-ops/recruitment`) and "My part in hiring" are in the employee "My HR" menu with no menu permission, as "My HR view" is (D188). The pages check HR-ops grants. Someone with no part is told so, and told to ask management for the Department Head role or use My part in hiring. The sidebar never hid HR-ops entries by switch; with `recruitment` off each page says so, as before.
- **Raising without an opening.** `raiseRequisition` takes either an ATS opening, as before, or a role, a company, a department (a `Department` id from a list, never free text), a headcount (1–50) and an optional city. Owner, band, urgency, complexity, business reason and the launch rules are unchanged (`raiseGap`). A Department Head is offered only their own department, and the server checks the same thing (`canRaiseRequisition`).
- **Why the server makes the opening.** `RecRequisition.jobOpeningId` is required and the requisition guard forbids changing it ("a requisition's position … never changes"). A requisition with no opening, linked later, would need that column nullable, a guard change, and null-safe code in a dozen readers owned by other modules (dashboards, integrity scan, scorecard facts, reports). Instead, the request makes its ATS opening in the same transaction:
  - status `ON_HOLD`, so it is not on the careers page;
  - titled with the role and filed under the department's exact name, with the headcount;
  - the raiser as hiring manager and the owner as assigned recruiter;
  - an `OPENING_CREATED` event on the requisition marks it.
  HR completes it in the ATS. Marking the requisition **Published** puts an on-hold opening live (`IN_PROGRESS`). A declined request cancels the opening made for it. Resuming from hold puts it live only once it has been published. Linking a different, existing opening later is not offered, because the guard forbids it.
- **Department by id.** A new nullable column, `RecRequisition.departmentId`, stores the department chosen when the requisition was raised. It wins over the opening's text everywhere in recruitment: list and page access, steps, and offer department-head approvers (`offerContext`). Rows raised before this have none, so their opening's text is matched as before. From an existing opening, a picked department must still pass the raiser's check against the opening's own matched department, so a Department Head can't claim another department's opening.
- **Matching.** The opening's text is matched by id, or by name ignoring case and spacing (`matchDepartment`, shared by `departmentForOpening` and `departmentResolver`). It used to be case-insensitive only.
- **Decisions reach the raiser.** The raiser now gets an in-app notice when a request is approved or declined (`RecRequisitionRaiser`), as well as the owner.
- **Schema.** One additive, nullable column on an HR-ops table that is empty in production. No index, no foreign key, no guard change. Undo: `migrations/phase-7-requisitions.down.sql`.
- **Not changed here** (owned elsewhere): `dashboards.ts` and `server/dashboard-data.ts` still read a requisition's department from its opening's text. For a request this is the department's exact name, so they agree unless HR renames the opening's department in the ATS.

### D192. Links into CRM pages only for those they open for (go-live, JOURNEY_AUDIT 7, 10)
- `crmAccessFrom(session)` lists which CRM route permissions the viewer holds (`hr:read`, `recruit:read`, `performance:read`). It uses the same override-aware rule as middleware (`claimsAllow` + `routePermission`). `canOpenHref` checks a path against that list. `refLink(ref, crm)` and `attentionActionHref(…, crm)` return null for a CRM page the viewer can't open, so the record shows as plain text. Without `crm` they behave as before, so callers must pass it to get the check.
- On the requisition page, candidate names and the "ATS opening" button are links only for viewers who can open `/recruitment`. On the recruitment approvals page, candidate names follow the same rule.
- The "approval decided" notice links to the position's requisition (or the requisition list) instead of the candidate's ATS page.

### D193. One "waiting for you" count in hiring (go-live, JOURNEY_AUDIT 8)
My Work and the approval centre show the same number (`hiringWaiting`). It is everything waiting for the person, each item counted once:
- requisitions to decide;
- approvals they may decide (counted once by id, wherever they are listed);
- possible conflicts to review;
- candidates needing an independent evaluator;
- interviews they owe a scorecard for;
- evaluator assignments they haven't declared on.

My Work says what the number is made of, and opens My part in hiring, or the approvals page when only decisions wait. Both hiring pages show the full count and link to the other page for its items. `getRecruitmentQueueCount` and `getMyRecruitmentPartCount` both return it.

### D194. First-use fixes found on production (22 Dec)

The owner could not give a task or raise a hiring request on production: nothing was set up yet (no task categories, nobody named in HR roles). Fixes:

- **A task needs only what, who and when.** Category defaults to General; the company defaults to the person's own and switches back to it when the person changes. The first time the form opens with no active category, the standard categories are added (an existing category is never changed). If all were switched off, General is switched back on.
- **Hiring request owner.** Left blank, it goes to the only person with a recruiting role for that company. If nobody holds one yet, the person raising it is the owner and can hand it to HR later with "Change owner".
- **Self-approval (owner decision, 22 Dec).** The person who raised a hiring request may approve it only when nobody else holds Management or CEO for that company. The history notes "Decided by the person who raised it". The database guard enforces the same rule (guards version 11).
- **The daily report is never owed for a day before it started** for that person: not before the day it was switched on, nor before their first writing role. This applies to their page, the team numbers and the monthly score, matching the reminder job.
- **Daily checks with no templates** say so, and point admins to "Add defaults".
- **Roles form.** The person picker is full width, the role has no default (it was Verifier), and a one-line description shows the selected role's meaning.

### D195. Attendance with photo and location (22 Dec, switch `attendance_guard`, off)

The owner reported people, HR included, cheating on attendance. Production showed (last 30 days):
- 0 of 397 attendance days had a photo; 59% of check-ins had no GPS; no employee was assigned to an office site.
- HR cleared 237 of 238 location flags and approved 157 of 158 corrections, including 5 of her own.
- Corrections averaged 14 per person a month, against a policy limit of 3 that was never enforced.

Owner decisions (22 Dec):
- **Away from the office:** the punch is allowed as a field visit, with a reason, and the manager approves the day. *Clarified by the owner on 31 Dec: HR approves it after checking with the person's manager.*
- **Face check:** a photo is required and people review it. No automatic face matching, so no biometric data is processed.
- **HR's own attendance** goes to Management.
- **Corrections past the monthly limit** go to Management.

What it does, with the switch on:
- **Punch.** A live photo from the in-app camera is required (no gallery), with name, server time and coordinates stamped on it. A location is required.
  - Inside an assigned site with a fix of 100 m or better, it is an office punch.
  - Anywhere else, or with a rougher fix, the person gives a reason, and the day waits for approval as `awayStatus = PENDING`.
  - The punch time is the server's clock. A short-lived signed token, opened with the camera, stops old or replayed requests.
  - The same photo used twice is refused.
  - One browser or phone punching for two people on the same day is flagged.
- **Pilot.** HR settings can name people to try it first; nobody named means everyone. The punch rules apply only to the pilot; the decision rules below apply to everyone once the switch is on.
- **Review** (`/people/attendance/flagged`, now "Attendance review"):
  - It shows the profile photo and the check-in and check-out photos, both map points and the reason.
  - Approve clears the flag. Reject (away punches only, reason required) marks the day ABSENT.
  - A "who decided what, last 7 days" list counts each person's decisions and any on their own attendance.
- **Nobody decides their own.** Nobody approves, rejects or clears their own punch or correction.
  - If the person can approve attendance themselves (`hr:approve`/`hr:admin`, or an HR or Management HR role), only CEO/Management decides theirs.
  - Whoever entered a day by hand can't also check it.
- **Corrections.** Once the month's corrections (pending or approved) reach the policy limit (default 3), the next one has `needsManagement`, and only Management decides it. `decidedByUserId` records who decided, since Management may have no employee record.
- **Days entered by hand** need a reason, can't be your own, and are flagged until someone else checks them.

Limits:
- A browser can't detect a fake-GPS app. A coarse or impossible fix shows as "away" and needs approval, and the photo shows where the person is.
- A pending away day counts as Present until it is rejected. Payroll doesn't read attendance directly, so review the list before marking LOP.

Schema: additive and nullable only. New fields on `AttendanceRecord` (device ids, photo hashes, away fields, `markedById`) and `Regularization` (`needsManagement`, `monthCountAtRequest`, `decidedByUserId`), plus three plain indexes.
