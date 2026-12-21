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
