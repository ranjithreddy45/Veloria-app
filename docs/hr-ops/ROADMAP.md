# HR-ops roadmap

From the Phase 0 audit ([AUDIT.md](AUDIT.md)). Each phase is one branch, tested and committed before the next, ending with an independent review against [SPEC.md](SPEC.md). Data model: [DATA_MODEL.md](DATA_MODEL.md). Why things are built this way: [DECISIONS.md](DECISIONS.md).

Stop points (spec 0.3): merging to `main`, deploying, any production migration, sending real messages, deleting or overwriting data, touching existing employee/user tables. Everything new is behind an `HrOpsFlag`, off by default.

## Phase 1: foundations and tasks (spec 2, 3) — AC 1, 7, 8, 14

Build:
- `HrOpsFlag` store and settings screen (management only).
- `HrOpsRoleGrant` + one access check `hrOpsCan()` used by every HR-ops page, action, API route, export and notification link; confidential permissions per record type; view/export logging.
- Business calendar service (`src/lib/hr-ops/calendar.ts`): per company/team hours and weekly offs, `Holiday`, approved leave; working-minutes arithmetic, unit-tested. Seed HR 10:00–19:00 Sun off, Veloria sales Tue off.
- Append-only `HrOpsAuditEvent` + DB triggers from `prisma/bootstrap.ts`; test that UPDATE/DELETE by the app's DB user fails (AC 7).
- `HrTask` lifecycle as a pure state machine (transitions table from spec 3.2, verifier ≠ assignee, overdue computed), `HrTaskEvent` history, evidence attachments, extension requests, reassignment, cancel with reason, duplicate warning.
- Views: list, Kanban (status columns, drag = transition), calendar (month grid), timeline (task history); quick assign; one-click update; search; saved filters (`SavedView` entityType `HR_TASK`); recurring tasks deferred to Phase 3 (shares the checklist generator).
- Task-assigned notification through the Phase 2 outbox interface (in-app only in Phase 1, sandboxed).

Reuse: `PageHeader`, `DataTable`, `KanbanBoard` + dnd-kit board, `ViewTabs`, month grid from leave calendar, `FileUpload` + `storeIncomingFile`, `notify`.

## Phase 2: follow-up engine (spec 4) — AC 2, 3, 4, 15, 16

- `HrOpsReminderRule` table seeded with the spec 4.1 defaults; management editor; changes audited and applied from then on.
- Engine as a pure function `(task, rules, calendar, now) → actions`, run every 5 min in the `fast` lane under a lease; every action keyed so double runs do nothing.
- Recipient resolution across levels with dedupe and send-once-at-highest-level (AC 4).
- `HrOpsDelivery` outbox: unique key, retries with back-off, admin flag on give-up (AC 16); quiet hours, digest, daily cap with critical exemption; sandbox mode.
- Delay explanation form (7 questions); blocks other status changes on that task; proposed date → extension request.
- Leave pause and High/Critical reassignment prompt; completed/cancelled/submitted tasks stop reminders (AC 15).
- Approval centre (read model) with waiting time and escalation of its own items.
- Notification preferences per channel; escalations cannot be switched off.
- Carried over from Phase 1 — done in Phase 2: HR tasks in `/my-work`; calendar loader (holidays + approved leave); calendar membership. Moved again: the "No verifier assigned" state in the attention view (Phase 6 — today management gets a message), saved filters (`SavedView` entityType `HR_TASK`) and editing a task's dependency person/department (Phase 6, with the dashboards' filters).
- WhatsApp templates list with draft wording for the owner (not sent).

## Phase 3: checklists and daily report (spec 5, 7) — AC 5, 6

- Template editor (management), seed templates from spec 5.2: daily, weekly, monthly, the eight scorecard items (active) and two suggestions (inactive).
- Idempotent generator (unique key per item + owner + company + period), only on the owner's working days (calendar service).
- Auto-complete rules for items the data proves (leave applications pending, attendance discrepancies, onboarding documents …), marked "auto".
- Missed items stay visible; one short reason per missed day.
- Recurring HR tasks reuse the generator.
- End-of-day report: generated from CRM activity, HR adds explanations only, reminder 18:30, due 19:00, none on weekly off/holiday/leave, locked on submit, corrections appended; management daily summary.
- Status (21 Dec 2026): built on `hr-ops/phase-3-checklists`, draft PR stacked on PR #120 — see PROGRESS. Decisions D37–D47. Built as planned, with these differences: verification methods are automatic / proof (note or file) / verifier (D42); four automatic items — leave applications, attendance corrections, overdue tasks explained, end-of-day report submitted (D40); recurring tasks follow the tasks switch and are kept to one per period by their own table, not a unique key on `HrTask` (D43); no per-item checklist reminders (D46). Moved to Phase 4: "candidates contacted" in the end-of-day report (needs the stage history).

## Phase 4: recruitment (spec 6.1–6.3) — AC 9, 10

- Requisition record with band deadlines (table in spec 6.2, editable), approval, owner, clock from approval.
- Candidate stages mapped onto the spec's 16-step pipeline; stage-event history; mandatory exit reasons; optional stages by band; skip needs approval.
- Management clocks (requisition decision 24 h, interview slot 48 h, feedback 24 h) logged and excluded from HR's score.
- Inactivity flag (no meaningful activity for N working days, default 3).
- Fair hiring: mandatory source/referral/relationship declaration, repeated at offer; server-enforced conflict block with independent evaluator and unconflicted approver (open item 1); hard-match undeclared-link flags; blind scorecards; offer prerequisites and above-band approval.
- Bench of pre-screened candidates per repeat role.
- Status (21 Dec 2026): built on `hr-ops/phase-4-recruitment` (stacked on Phase 3), not merged, not deployed — see PROGRESS. Decisions D48–D67. Independent review fixes D68–D79 (offers and hiring only inside a running process, department heads by department, company scoping and pay visibility, My part in hiring, clocks close and pause, DB-checked status moves). Built as planned, with these differences: management clocks in calendar hours (D51); the spec's address hard-match is impossible — `Employee` has no address — so phone and email only (D61); offer stages follow the ATS offer's status (D58); blind scorecards replace the ATS's free rating while the switch is on (D64); hold moves the deadlines by the time held (D56). "Candidates contacted" added to the end-of-day report (D66).

## Phase 5: quality of hire, scoring, integrity (spec 6.4, 8, 9) — AC 11, 12

- Review milestones 7/15/30/60/90/180 days after joining (owner = reporting manager), short forms at 7/15, full from 30; new-employee feedback beside the rating; analysis by recruiter/department/source/role with minimum sample size.
- Minimum records the KPIs need: probation end date, exit type, statutory filings with proof, payroll input submission and corrections, grievances (with POSH restricted), standby bench, hiring-tracker and monthly-report submissions.
- Versioned 13-KPI scorecard; scoring rules incl. half points, pass/fail KPIs 6 and 13, two-part KPIs, gap defaults, missing-data redistribution, "insufficient data" under 60 measurable points, exclusions shown, shadow first month, disputes. Never linked to pay or discipline.
- Operating-discipline indicators (shown, not scored).
- Integrity flags with neutral wording and reviewer outcome; rejected backdating attempts (logged by the Phase 1 triggers) feed the "altered closed records" flag.
- Status (21 Dec 2026): built on `hr-ops/phase-5-scoring` (stacked on Phase 4), not merged, not deployed — see PROGRESS. Decisions D80–D115. Built as planned, with these differences: payroll inputs are the checklist item, not a separate submission record (D109); per-company results live inside the one snapshot row (D107); every month stays shadow until management names the first live month (D97).

## Phase 6: dashboards and reports (spec 10, 11) — AC 13, 17

- One metric service returning counts and record ids; every number clickable to its records.
- HR management dashboard, recruitment dashboard, "Management Attention Required" (ranked, rule-based impact and recommendation, actions in place), individual views.
- The eleven reports with date filters, previous-period comparison, CSV/Excel/PDF (Excel dependency decided here), scheduled delivery, permission-aware exports.
- Status (22 Dec 2026): built on `hr-ops/phase-6-dashboards` (after Phase 5) and review-fixed (D173–D188), not merged, not deployed — see PROGRESS. Decisions D136–D188. Built as planned, with these differences: Excel is CSV that Excel opens and PDF is the browser's print (no new dependency, D153); attention actions open the page where the existing action is rather than acting in the panel (D163), and in-place escalate and grievance reassignment are not built (D184, owner question 48); seeded schedules deliver in the app only until owner question 47 (D166).

## Phase 7: release readiness

Full regression against the Phase 0 baseline, security review per role, migration rehearsal (up and down), deploy and rollback runbook, user guides/SOPs per role, `COMPLETION_REPORT.md`. Owner decides on deployment.

**Rollout after deployment** (spec 13): tasks, reminders, five or six daily checklist items, the EOD report; the rest by flag.

## Owner questions

Built with the default shown; collected here for one answer session.

| # | Question | Default until answered |
|---|---|---|
| 1 | Unconflicted approver when the MD is conflicted | Another Management grant; none → approval stays blocked |
| 2 | Charter scoring gap defaults (spec 8.1) | (a) two-part KPIs: each part half the points; (b) half-point bands for non-percentage measures — interviews per offer >4 and ≤5, payroll corrections exactly 1, voluntary attrition >4% and ≤6%; (c) KPI 2 uses the last three months when fewer than 3 hires reach day 90 |
| 3 | WhatsApp number for internal alerts | In-app and email only |
| 4 | POSH Internal Committee members | None; POSH type locked |
| 5 | Data retention periods | Keep everything |
| 6 | Confirm a separate HR task list (`HrTask`) instead of extending CRM tasks (DECISIONS D2) | Separate, shown together in My Work |
| 7 | Who holds the Verifier, CEO and Management grants (no names in code) | Nobody until granted; verifications wait, flagged |
| 8 | Duplicate employee tables: `FinEmployee` and `StaffProfile` hold salaries outside `Employee` (AUDIT §1) | Left untouched; HR-ops uses `Employee` only |
| 9 | Weekly offs in leave and payroll calculations are hard-coded Sat/Sun (AUDIT §4) — fix separately? | Left untouched (payroll impact) |
| 10 | Fix the unauthenticated `/api/health/email?test=` sender now, separately | Recommended immediately |
| 11 | Which cron actually runs on the server (the `fast` lane is driven by GitHub Actions) | Check before go-live |
| 12 | Production schema rule: the repo's knowledge base says "no db push in production", every deploy script uses `db push` (DECISIONS D10) | Follow `db push`, also ship explicit up/down SQL |
| 13 | Confirm the separate HR-ops role-grant table and delivery outbox (DECISIONS D5, D13) | Built as recorded, reversible exceptions |
| 14 | May HR-ops read production to count duplicate employee *rows* (AUDIT §1)? | Not read |
| 15 | Run the app as a database role that does not own the tables, so nobody with the app's credentials can disable the HR-ops guards (DECISIONS D30) | App keeps the owner role; guards stop the app, not the owner |
| 16 | Escalation when one person holds several levels: one message per step (day 1 as manager, day 3 as CEO) or one message per task ever (DECISIONS D31) | One per step |
| 17 | Set `HR_OPS_OUTBOUND_LIVE=1` on production and turn on "Send HR-ops emails" when ready (D35) | Email logged, not sent |
| 18 | Which checklist items to switch on at go-live — the spec suggests five or six daily items first (spec 13, DECISIONS D47) | Every seeded item active except the two suggestions; management switches items off in the template screen before turning checklists on |
| 19 | Due days the spec leaves open: statutory filings with proof, and payroll inputs cut-off (DECISIONS D47) | Statutory by the 15th, payroll inputs by the 25th (moved to the nearest earlier working day) |
| 20 | Default optional stages per band (DECISIONS D55): A — assessment, reference verification, salary negotiation; B — reference verification; C, D — none; LAUNCH — resume screening, HR screening, assessment, reference verification | As listed; management edits them in Recruitment settings |
| 21 | The spec asks for hard-match flags on address, but `Employee` has no address field (D61) | Phone and email only; add an address field later if wanted |
| 22 | Job openings without a requisition (all openings today): no band, so no deadlines, no skip rules, no delay flags (D55) | Fair-hiring rules still apply to them; raise a requisition to start the clock — and, after review, to make an offer (question 27) |
| 23 | Hold: pause the deadlines by the time held (D56), or keep them running | Paused |
| 24 | Offers on a requisition with no band top (D59) | Counted as above band: management approves every such offer |
| 25 | Interview-slot clock: from Shortlisted until an interview is scheduled (D51) — or until the interview is held? | Until scheduled |
| 26 | Who holds the Department Head grants for offer approvals (D59, D71) | Nobody yet: falls back to Management. A grant must name the department it heads |
| 27 | While the switch is on, an offer needs a running requisition for its position, an application, and the candidate at Shortlisted or later (D73). Offers on openings with no requisition are refused | Refused: raise and approve a requisition first |
| 28 | Candidates whose offer was accepted before the switch went on (no Offer accepted stage recorded) can't be hired through the CRM while it is on (D74) | Move them to Offer accepted through the offer, or hire them before switching on |
| 29 | The ATS's job-opening department is free text; it is matched to a Department by name (D71). Unmatched text means no department head | Fall back to Management; fix the department names to match |
| 30 | Pay visibility (spec 2.1, D75): the HR-ops screens show CTC only to payroll, CEO/Management/HR Head and people taking part in the offer; the ATS's own offer list still shows it to every `recruit:read` user | Leave the ATS list as is; restrict it later if wanted |
| 31 | KPI 1: count requisitions or heads (positions)? (D88) | One per requisition, met when its positions joined |
| 32 | KPI 9: does an uploaded KRA document count as "scored"? (D91) | Yes — a submitted KRA scorecard or an uploaded KRA document for the month |
| 33 | Should HR Executives get a scorecard too? (D95) | No — HR Head grant holders only |
| 34 | What may the reporting manager see of the new employee's own feedback? (D102) | The three ratings; the comment only management and the HR head |
| 35 | Which month goes live (rated) after the shadow period? (D97) | None: every month is shadow until management sets it |
| 36 | Confirm the inclusive half-point edges and that a measured part carries a two-part KPI when the other part has no data (D80, D81) | Inclusive; the measured part carries the KPI |
| 37 | Statutory due days fixed by rule (D121): PF and ESI on the 15th, PT (Karnataka) on the 20th of the following month; LWF and S&E typed and, when the HR Head types them, confirmed by management. Right days and states? | As listed |
| 38 | Which integrity findings may change a score (D118)? | Bulk changes: every KPI; undeclared links: KPI 4 only; the rest (duplicates, repeated extensions or reopens, closed-record edits, no progress, end-of-day mismatch) are reviewed but never scored |
| 39 | The HR Head's own disciplinary entries, involuntary exits and typed filing dates wait for management confirmation (D121) rather than raising a flag. Agree? | Confirmation |
| 40 | Should someone in the employee's reporting line above them (not only outside it) be refused a probation decision? (D125) | No: only the employee and those below them are refused |
| 41 | Should the HR Head see the Management Attention panel, and other HR staff's scorecards? (D147) | No to both: the panel is for CEO and Management (auditors read it); it mostly concerns HR's own work |
| 42 | Is CSV that opens in Excel enough, or are real .xlsx files needed? (D153) | CSV (UTF-8 with BOM); .xlsx would add a library |
| 43 | Which recruitment costs count for cost per hire, and who records them? Should costs not tied to a position count? (D143, D170) | Agency, job board, referral bonus, assessment, advertising, other; recorded by Management and the HR Head; costs without a position count for their company |
| 44 | Are the default schedules right, and should any of the six monthly reports that start off be on? (D155) | Daily activity 19:45, pending and overdue 10:15, weekly Monday 11:00, monthly the 3rd at 11:00; the six others off |
| 45 | Are the attention thresholds right? (D149) | Critical overdue 3 working days; High with no update 1 working day; 2 extensions; 7-day look-back; attendance 24 h; quality drop 10 points on 5 hires; score drop 10 points |
| 46 | Should department heads receive the department-wise manpower report for their department each month? | No (they can open it) |
| 47 | Should scheduled reports go by email as well as in the app, and may they go to addresses outside the company domain? (D166) | In the app only; email is a per-schedule choice, logged outside production, and carries only a title and a link |
| 48 | Spec 10.3 lists in-place actions on attention items. Should "Escalate" exist, and to whom, and should management be able to reassign a grievance's handler? (D184) | Not built: an item opens the page where the existing action is (task reassign and comment, approvals, records); no escalate button and no grievance reassignment until decided |
