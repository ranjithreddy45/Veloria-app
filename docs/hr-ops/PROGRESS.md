# HR-ops progress

Resume from this file. Spec: [SPEC.md](SPEC.md) · plan: [ROADMAP.md](ROADMAP.md) · decisions: [DECISIONS.md](DECISIONS.md) · model: [DATA_MODEL.md](DATA_MODEL.md) · audit: [AUDIT.md](AUDIT.md)

| Phase | Status | Branch |
|---|---|---|
| 0 Audit | **Done** 21 Dec 2026 — reviewed, fixes applied, committed | `hr-ops/phase-0-audit` |
| 1 Foundations and tasks | **Done** 21 Dec 2026 — CI green on the HR-ops tests (AC 1, 7, 8, 14) | `hr-ops/phase-1-foundations` |
| 2 Follow-up engine | **Done** 21 Dec 2026 — reviewed, fixes applied; CI green on the HR-ops tests (PR #120) | `hr-ops/phase-2-follow-up` |
| 3 Checklists and daily report | **Built** 21 Dec 2026 — draft PR stacked on PR #120; not merged, not deployed; awaiting CI | `hr-ops/phase-3-checklists` |
| 4 Recruitment | **Built** 21 Dec 2026 — not committed by the builder, not merged, not deployed; awaiting review and CI | `hr-ops/phase-4-recruitment` |
| 5 Quality and scoring | **Built** 21 Dec 2026 — not committed by the builder, not merged, not deployed; awaiting review and CI | `hr-ops/phase-5-scoring` |
| 6 Dashboards and reports | **Built and review-fixed** 22 Dec 2026 — built in 15e8c44b; review fixes in the working tree, not committed by the builder; not merged, not deployed; awaiting CI | `hr-ops/phase-6-dashboards` |
| 7 Release readiness | Not started | — |

## Phase 0 — done

- Spec saved as `docs/hr-ops/SPEC.md` (21 December 2026 version). No earlier HR-ops work existed anywhere (DECISIONS D0), so nothing was corrected.
- Five parallel read-only audits merged into AUDIT.md; ROADMAP, DECISIONS, DATA_MODEL written; `CLAUDE.md` created with a pointer.
- Baseline recorded (AUDIT §7): unit 4311 passed / 2 pre-existing failures (local, and CI run 50802182112); integration 4 failing files (CI); e2e 4 failing tests (closest PR run 50802163705).
- Independent review (a separate agent that did not write the work): **PASS WITH FIXES**. All 8 required fixes applied: commit the files; rename the clashing `HrReminderRule` (D22); correct the trigger claim (`fin_balance_check` exists); protect completion times on mutable rows (D9); side tables instead of new `Employee`/`EmployeeJourney` columns (D23); record the role-grant and outbox exceptions to spec 0.2 (D5, D13); real CI baseline; settings/retention/band-policy tables (D24). Cheap optional improvements applied (status count, spec challenges D25, approval-centre scope, exclusion periods, KRA id mapping, KPI 12/13 storage, CLAUDE.md additions, owner question 2 detail).

## Phase 1 — done (21 Dec 2026), pending CI

Branch `hr-ops/phase-1-foundations`, draft PR into `main` (not to be merged without the owner).

- **Schema** (additive; existing tables untouched): flags, settings, retention, role grants, work calendars, append-only audit, task categories, `HrTask` + events, evidence, extensions, exclusions.
- **Rules** (`src/lib/hr-ops/`, pure, unit-tested): `calendar.ts` (spec 2.2), `task-machine.ts` (3.2), `access.ts` (roles, scope, verifier ≠ assignee, Super Admin bootstrap only), `duplicates.ts` (3.3), `evidence.ts` (file check by bytes).
- **Database guards** (`db-guards.ts`, D9/D26/D30): append-only history and audit; completion times stamped by the DB and never changed; completed tasks only reopenable; deadline moves only with an approved extension; cancelled tasks frozen; no deletes or truncates. Down SQL: `migrations/phase-1.down.sql`.
- **Server actions**: `hr-ops-task.actions.ts` (list scoped in the query, detail, create with duplicate warning, status changes incl. auto-verify, updates, evidence, extension request/decision, reassign, comments; in-app notifications with title + link only) and `hr-ops-admin.actions.ts` (switches, grants, categories, calendars, defaults; all audited).
- **Screens**: `/hr-ops/tasks` (list, board, calendar, timeline; filters; new-task dialog), `/hr-ops/tasks/[id]` (actions first, two taps from a notification), `/hr-ops/settings`. Menu "HR accountability" under People (D27). Module off by default.
- **Tests**: unit 4364 passed, 2 pre-existing failures only (baseline). Integration (CI only — needs `veloria_test`): `src/lib/hr-ops/db-guards.integration.test.ts` (AC 7) and `src/actions/hr-ops-task.integration.test.ts` (AC 1, 8, 14 for every role, flag off, duplicate warning, deadline extension, verifier send-back, XSS file refused).
- **Independent review**: PASS WITH FIXES; all 10 required fixes applied (D28–D30 and the notes above).

Acceptance criteria for Phase 1: AC 1, 7, 8, 14 — implemented and covered by the integration tests above; **verified only once CI runs them** (no local Postgres).

Deferred to Phase 2 (ROADMAP): `/my-work` listing, calendar loader (holidays + approved leave), calendar membership, "No verifier assigned" state, saved filters, editing a task's dependency person/department.

## Phase 2 — done (21 Dec 2026)

Branch `hr-ops/phase-2-follow-up` (stacked on Phase 1), draft PR. Not to be merged without the owner.

- **Engine** (`src/lib/hr-ops/engine.ts`, pure): every spec 4.1 rule — unacknowledged, 24 h / 2 h before (moved into the last working window, skipped if created after, merged when they coincide), overdue, explanation at 2 working hours, escalation at 1/2/3 working days, daily follow-up, leave pause + High/Critical reassignment prompt, approval clocks; overdue time excludes confirmed external dependencies. Rules in `HrOpsReminderRule` with explicit units, editable, versioned, audited (D32).
- **Outbox** (`outbox.ts`, `server/engine-runner.ts`): keyed deliveries, so a double run never double-sends; in-app always, email sandboxed unless explicitly live (D35); quiet hours + daily cap for email (D33); retries with back-off, then FAILED + admin alert; messages re-checked before sending (D36). Escalation semantics D31. Runs every 5 minutes in the fast cron lane under a lease.
- **Delay explanation** (seven questions, append-only, one per deadline): blocks the assignee's status changes until given; a new date becomes an extension request.
- **Screens**: explanation card on the task, `/hr-ops/approvals` (approval centre + own email switch), rules/calendar membership/delivery log in settings, HR tasks in `/my-work` with "Explain the delay".
- **Tests**: unit 4393 passed, 1 pre-existing failure (`stranded-leads`; the fast-lane test was fixed, D34). Integration (CI): `src/lib/hr-ops/engine-runner.integration.test.ts` — AC 2, 3, 4 (incl. manager = CEO across days 1–3), 15 (incl. a held message dropped), 16.
- **Independent review**: PASS WITH FIXES; all 14 required fixes applied (D31–D36).
- `docs/hr-ops/WHATSAPP_TEMPLATES.md`: draft templates for the owner (WhatsApp stays off — open item 3). Down SQL: `migrations/phase-2.down.sql`.
- **CI (PR #120):** every HR-ops test passes, unit and integration. The checks that still fail predate the HR-ops work: the `stranded-leads` unit test, and the `acq-pipeline`, `invoice-cancel`, `portal-guest` and `sales-quotation` integration tests.

## Phase 3 — built and reviewed (21 Dec 2026), pending CI

Branch `hr-ops/phase-3-checklists` (stacked on Phase 2), draft PR stacked on PR #120. Not merged, not deployed; not to be merged without the owner.

- **Schema** (additive): checklist templates, items, instances, attachments, missed-day reasons, recurring tasks, end-of-day reports and their corrections; one new nullable column on `HrTask` (`recurrenceId`), no unique key on an existing table. See DATA_MODEL.
- **Rules** (pure, unit-tested): `checklist.ts` — periods, deadlines on the owner's calendar (D39), when to generate (D38), on time vs late, the four automatic rules (D40), item validation and the spec 5.2 seeds; `eod.ts` — report timing, escalation, summary window, settings checks, when an explanation is required.
- **Jobs** (`server/tick.ts`, the five-minute HR-ops tick; each part runs only while its switch is on and one failing part doesn't stop the others): generate checklist items, auto-complete, mark missed, generate recurring tasks (`server/checklists.ts`); end-of-day reminders, escalation and management summary (`server/eod-runner.ts`). All messages go through the Phase 2 outbox.
- **Database guards** (guards version 4, D41, D45): checklist completion time and on-time/late decided by the database; missed only after the period; a submitted report locked; missed-day reasons and report corrections append-only; nothing deleted or truncated.
- **Server actions**: `hr-ops-checklist.actions.ts` (my checklist, complete with proof, verify/reject, one reason per missed day, team view, templates and items, end-of-day settings, recurring tasks, the My Work summary) and `hr-ops-eod.actions.ts` (my report with the system-filled preview, submit and lock, append a correction, the day view for managers and management).
- **Screens**: `/hr-ops/checklists` (my list, missed days to explain, team view), `/hr-ops/checklists/templates` (checklists, items, recurring tasks, end-of-day settings), `/hr-ops/eod` (write today's report or a late one; the day view), `/hr-ops/eod/[id]` (a submitted report with its corrections), and an "HR checklist today / End-of-day report" card in `/my-work`. Two menu entries under "HR accountability". Both modules off by default (switches `checklists` and `eod`); "Seed defaults" in HR-ops settings adds the spec 5.2 checklists.
- **Tests**: unit `src/lib/hr-ops/checklist.test.ts` (periods, deadlines, generation, late, automatic rules, seeds, end-of-day timing), plus additions to `access.test.ts` and `db-guards.test.ts` — all pass locally. Integration `src/lib/hr-ops/checklists.integration.test.ts` — AC 5 (generation, a second run creates nothing, daily items only on working days), AC 6 (an incomplete item stays visible as Missed and closes only as late), the database guards, automatic completion, report lock and corrections, recurring tasks once per period, end-of-day reminder → missing → manager → management summary. It runs only in CI, against a database whose name ends in `_test` (no local Postgres).
- **Rollback**: `docs/hr-ops/migrations/phase-3.down.sql` (drops the Phase 3 triggers, tables, types, the `HrTask.recurrenceId` column, the two switches and three settings, skips queued end-of-day messages, and sets the guards version back to 3).
- Acceptance criteria for Phase 3: AC 5, 6 — implemented and covered by the integration test; **verified only once CI runs it**.
- **Independent review** (two reviewers, one on the data and jobs, one on actions, access and screens): no way found to see or change another person's records; 15 defects found, all fixed:
  - Data and jobs (D40, D41, D43, D44): every report asked for an explanation (the "submit the report" item counted as open); automatic items got on-time credit at midnight; a missed automatic item could never close; today's data closed past days late; a template edit changed items already made; escalations dropped after a weekend plus a holiday; switching the report on chased days before it; escalations lost when the manager's login was inactive; the report item's deadline ignored the setting; the unique key on `HrTask` (moved to a new table); three database-guard gaps.
  - Actions and screens: a recurring task could be assigned to a person in a company the assigner doesn't cover; large phone screenshots were refused (the shrunk picture's type didn't match the declared type — also fixed on the task page); today's items could fall off the list behind old missed ones; "Missing" shown before the deadline; missed days dropped from "explain" once closed late; opening a proof file also downloaded it; two screen texts.

## Phase 5 — built and review-fixed (21 Dec 2026), pending CI

Branch `hr-ops/phase-5-scoring` (stacked on Phase 4). Not merged, not deployed; not to be merged without the owner. Decisions D80–D115, review fixes D116–D135; owner questions 31–40. Scores inform decisions only: nothing in Phase 5 changes pay, starts discipline or decides probation (spec 0.3, 8.4).

- **Schema** (additive, DATA_MODEL "Phase 5"): 14 new tables — scorecard versions and snapshots, disputes, integrity flags, new-employee reviews, their corrections, the new employee's feedback, hire links, probation, exit type, statutory filings and notices, payroll corrections, grievances — and 3 enums. Nothing added to an existing table. Switches `hire_reviews`, `scorecard`, `integrity`, off by default.
- **Rules** (pure): `scorecard.ts` (13 KPIs, half points, pass/fail, two-part KPIs, exclusions, missing-data spreading, insufficient data under 60 points, shadow, ratings, `compareResults`), `quality-of-hire.ts` (milestones, forms, system fields, analysis with minimum sample), `integrity.ts` (seven detectors, neutral wording), `scorecard-io.ts` (what a snapshot stores). `managementLostSpans()` added to `recruitment.ts`, tested to agree with `hrAttributableLateMinutes`.
- **Loaders and jobs** (`server/`): `scorecard-data.ts` gathers each KPI's facts from the real tables with record ids (requisitions and management clocks, offers, stage history, hire links and reviews, filings and notices, checklist items, payroll runs and corrections, KRA, employees and exits, grievances — never POSH); `scorecard-jobs.ts` (versions, snapshots, revisions, recalculate-and-compare, the monthly snapshot on the 3rd); `hire-reviews.ts` (hire link, six milestones, reminders, feedback asks); `integrity-scan.ts` (five-minute and daily scans). All in `tick.ts`; messages through the outbox, title and link only. The hire link and reviews are written when an employee is created from a candidate (`recruit-hire.actions.ts`), and backfilled each sweep.
- **Database guards** (version 6): snapshots, versions, review corrections, feedback, hire links, notices and payroll corrections append-only; disputes and flags decided once and never by the person concerned; reviews locked when submitted; filings filed once with proof; grievances closed once; nothing deleted or truncated.
- **Server actions**: `hr-ops-scorecard.actions.ts` (scorecard with drill-down, live current month, disputes and explanations, decisions, recalculate, snapshot on demand, versioned settings), `hr-ops-integrity.actions.ts` (list, explain, review, scan now), `hr-ops-reviews.actions.ts` (reviews, corrections, feedback, quality of hire), `hr-ops-records.actions.ts` (filings, notices, payroll corrections, grievances, exit type, probation).
- **Screens**: `/hr-ops/scorecard` (every number opens its records; exclusions with who confirmed them; disputes; shadow vs live; recalculate and compare), `/hr-ops/scorecard/settings`, `/hr-ops/integrity`, `/hr-ops/reviews`, `/hr-ops/reviews/quality`, `/hr-ops/records`; four menu entries.
- **Tests**: unit `scorecard.test.ts` (64), `quality-of-hire.test.ts` (17), `integrity.test.ts` (24), `scorecard-io.test.ts` (6), `recruitment.test.ts` (47), `db-guards.test.ts` (version 6) pass; full unit suite 4686 passed, 1 failed (the pre-existing `stranded-leads`). Integration `src/lib/hr-ops/scorecard.integration.test.ts` (8 tests; CI only, `_test` database): **AC 11** — a hire from a candidate gets its link and all six reviews (forms, owner, due dates), a second run creates nothing, an overdue review reminds its owner, attendance and retention are filled by the system, outsiders and the new employee are refused, a submitted review is locked and corrected beside it; **AC 12** — a seeded month (80% positions = half points, a management delay taken off, a pass/fail filing with proof, a KPI with no data) is stored once, recalculated from stored inputs and from the source records with no difference, and every record id in it exists; an upheld dispute and a confirmed flag each add a revision and leave the old one; the person scored can't decide either; snapshots, versions, disputes, flags, filings and grievances refuse edits and deletes.
- **Rollback**: `docs/hr-ops/migrations/phase-5.down.sql` (drops the Phase 5 triggers, functions, tables and types; skips queued Phase 5 messages; removes the switches and settings; guards version back to 5).
- Acceptance criteria for Phase 5: AC 11, 12 — implemented and covered by the integration test; **verified only once CI runs it**.

### Review findings fixed (21 Dec 2026)

Two independent reviews of commit 9e9549a1, plus Phase 7 security items S-2, S-4, S-6 and S-7. Every finding is fixed in the working tree (D116–D135). Guards version 7. Nine new columns, all defaulted or nullable: `needsConfirmation`, `confirmedById` and `confirmedAt` on `HrGrievance`, `HrStatutoryFiling` and `HrExitDetail`.

| # | Finding | Fix |
|---|---|---|
| D1 | KPI 10 counted reviews for people who had left | Due on or after the exit, or record deleted: excluded "Left before day N"; no reminders (D116) |
| D2 | Leave before a deadline's clock started extended it | Exclusions clipped to the fact's `windowStart`; no 60-day reach-back (D117) |
| D3 | A dispute or flag on one record changed other KPIs, even for someone else's action | `<req>@join` / `<req>@shortlist` fact ids; disputes match KPI + record; `FLAG_KPI_SCOPE`; only flags about the subject; no-score kinds make no revision (D118) |
| D4 | A requisition on hold was scored as missed | Open-hold exclusion from `heldAt` to as-of (D119) |
| D5 | KPI 4 ignored offers that fell through | Any exit after release = not accepted; after acceptance = failed to join (D120) |
| D6 | Bulk-update flags re-raised as the window slid | Bursts sharing an event with an existing flag for the actor dropped; view logs ignored (D122) |
| D7 / A7 | The HR Head set their own dates and categories | Statutory due days derived; notices refused in snapshotted months; HR Head's DISCIPLINE, INVOLUNTARY and typed dates wait for management confirmation (D121) |
| D8 | Flags and disputes unordered | Sorted by id (D123) |
| A1 | A person saw and closed grievances about themselves | Hidden and refused, POSH committee included (D124) |
| A2 | A person decided their own probation | Refused for self and anyone below the employee, in the action and the DB (D125) |
| A3 | A flag changed the HR Head's score unseen; they could review it | Visible to its subject by employee id; review refused; changed records link to the flag (D126) |
| A4 | Scorecard limited to the home company | Any covered company; result, breakdown and disputes limited to the viewer's companies (D127) |
| A5 | Drill-down didn't open the counted records | `/hr-ops/records?ids=`, `/hr-ops/open` resolver, flag shown whatever its status, read-only records for auditors (D128) |
| A6 / S-2 | Confidential views not logged | `logConfidentialView` (ids only) on grievances, scorecard, review, candidate HR panel, task/checklist files, filing proof (D129) |
| A8 | UI and server disagreed | Settings readable while off; snapshot button by server rule; probation buttons only to deciders (D130) |
| A9 | A new HR Head saw their own day-90 outcome | Subject's own hire excluded (D131) |
| S-4 | Filing proof unchecked and unopenable | `checkEvidence` + `getFilingProof` + "Open proof" (D132) |
| S-6 | Tick wrote before new guards existed | `ensureHrOpsGuards` first (D133) |
| S-7 | Department Heads couldn't raise or read requisitions | Opening's department in the scope (D134) |
| Addendum | Queued messages sent after their module was switched off | Marked `SKIPPED`, kept (D135; RUNBOOK 2.3) |

Tests:
- New unit tests are in `review-fixes.test.ts` (20), plus additions to `scorecard.test.ts` (72) and `quality-of-hire.test.ts`.
- `scorecard.integration.test.ts` now covers:
  - D3: fact ids; a positions dispute leaves KPI 3a alone; a flag about another person, or of a kind that scores nothing, makes no revision; a bulk flag applies per KPI and links back;
  - A1 and the view log;
  - A2 in the action and the DB;
  - D7 confirmation;
  - S-4 type check.

## Phase 4 — built and review-fixed (21 Dec 2026), pending CI

Branch `hr-ops/phase-4-recruitment` (stacked on Phase 3). Not merged, not deployed; not to be merged without the owner. Decisions D48–D67, review fixes D68–D79; owner questions 20–30.

- **Schema** (additive, DATA_MODEL "Phase 4"): 13 new tables (band policy, requisition and its history, stage history, management clocks, delay flags, declarations, conflicts, independent evaluators, scorecards, approvals, bench roles and entries) and four nullable columns on the ATS (`RecCandidate.referralName`, `referredByEmployeeId`, `RecApplication.hrStage`, `RecOffer.selectionReason`). No unique key on an existing table. Switch `recruitment`, off by default.
- **Rules** (`src/lib/hr-ops/recruitment.ts`, pure): the 16-step pipeline and its mapping to the ATS stages, moves/exits/skips, band policies and deadlines, milestones, delay and inactivity states, management clocks and lost time, approver resolution (open item 1), blind-scorecard visibility, offer prerequisites, hard-match normalisation.
- **Jobs** (`server/recruitment.ts`, in the five-minute tick): delay flags for shortlist/offer/join deadlines and inactivity, owner message plus the Phase 2 escalation ladder; management-clock reminders and escalation; approval reminders, "blocked" notices and escalation; hard-match scan and conflict-review messages. All through the Phase 2 outbox.
- **Database guards** (version 5, D67): stage and requisition history, declarations and scorecards append-only; an application's spec stage changes only with its history row; requisition approval, deadlines, hold time and milestones protected; conflicts, approvals, clocks, flags, evaluators and bench entries change only in their allowed ways; nothing deleted or truncated.
- **Enforcement in the ATS** (`server/recruit-hooks.ts`, no-ops with the switch off): `recruit.actions.ts`, `recruit-candidate.actions.ts`, `recruit-public.actions.ts`, `recruit-bgv.actions.ts`, `recruit-hire.actions.ts` — conflict refusal and declarations on every evaluate/approve/negotiate/decide action, offer prerequisites on Send, stage history from ATS actions, hidden scores, requisition-owned job status.
- **Server actions**: `hr-ops-recruitment.actions.ts` (requisitions, steps, hold/cancel, owner, delay explanations; approvals and conflicts queue; declarations, hiring record, stage moves, skip requests, selection reason, offer approvals, scorecards, evaluators; band policies and settings; bench).
- **Screens**: `/hr-ops/recruitment` (list), `/hr-ops/recruitment/[id]` (detail, deadlines, clocks, flags, history), `/hr-ops/recruitment/approvals` (requisitions, approvals, possible conflicts), `/hr-ops/recruitment/my-part` (approvals, scorecards and evaluations waiting on the person — no ATS access needed, D76; count on My Work), `/hr-ops/recruitment/settings` (band table, inactivity, clocks), `/hr-ops/recruitment/bench`; an HR panel on `/recruitment/candidates/[id]` (hiring record, declarations, conflicts, evaluators, stage moves, scorecards, offer checklist); a count in `/hr-ops/approvals`; menu entry "Recruitment accountability". The end-of-day report shows "candidates contacted" (D66).
- **Tests**: unit `src/lib/hr-ops/recruitment.test.ts` (46), `access.test.ts` and `db-guards.test.ts` (version 5) pass; full unit suite 4467 passed, 1 failed (the pre-existing `stranded-leads`). Integration `src/lib/hr-ops/recruitment.integration.test.ts` (8 tests; CI only, `_test` database): approval and deadlines; **AC 9** — breached deadlines and inactivity flagged and messaged up the ladder, a second run creates no flag and no delivery twice, activity closes inactivity; stage history append-only and the `hrStage` guard; **AC 10** — declarations required, a conflicted recruiter refused on moves, scorecards and the ATS interview action, a declared conflict can't be dismissed; a conflicted MD refused, another Management holder approves (after declaring), the requester can't approve, and with every approver conflicted the approval stays blocked. Review fixes: a conflicted MD can't assign the evaluator and offer approvals wait for one; an offer against an opening the candidate didn't apply to, or before Shortlisted, or on hold is refused; hiring without an accepted offer and the Offered/Hired pool stages are refused; a conflicted scheduler is refused; only the owner explains a delay; the DB refuses Sourcing → Raised and stamps a clock's start; cancelling closes open clocks; the department head of the position's department (not a head with no department) gets the approval and decides it on My part in hiring.
- **Rollback**: `docs/hr-ops/migrations/phase-4.down.sql` (drops the Phase 4 triggers, functions, tables, types and four columns; skips queued recruitment messages; removes the switch and settings; guards version back to 4).
- Acceptance criteria for Phase 4: AC 9, 10 — implemented and covered by the integration test; **verified only once CI runs it**.

### Review findings fixed (21 Dec 2026)

Two independent reviews of commit 7b2e431d; every finding fixed in the working tree (D68–D79).

| # | Finding | Fix |
|---|---|---|
| S1 | Hire with no offer or approvals (pool stage HIRED) | Offered/Hired pool stages refused while on; hire only from Offer accepted / Joining confirmed with that offer accepted (D74) |
| S2 | Offer path ignored requisition, pipeline, evaluator | Offer create, send, accept, approvals and hire need an application to that opening, a running requisition, Shortlisted or later, and the evaluator rule (D73) |
| S3 | No first offer possible in the UI | Offer-stage declaration shown once declared for evaluation or shortlisted |
| S4 | "Range too long" crash in escalation | One-year look-back, per-flag try/catch, test dates within range (D68) |
| S5 | HR lateness reduced by the requisition decision | Decision clock excluded, clocks clipped to the hiring clock's start, hold time removed (D69) |
| M1 | Department heads and interviewers couldn't take part | `/hr-ops/recruitment/my-part` (D76) |
| M2 | Department head ignored the department | Heads of the position's department only; fallback to management (D71) |
| M3 | A conflicted manager shaped "independent" decisions | Assign/revoke evaluator and conflict review refused and hidden (D78) |
| M4 | A conflicted person could schedule an interview | Scheduler's fair-hiring check (D62 amended) |
| M5 | Cross-company reads; pay shown to every reader | Company-scoped panel, bench, evaluator list, bench role edits; CTC to payroll/management/HR head/participants (D75) |
| M6 | HR-owned clocks excused HR | Management clocks only: CEO/Management/Department Head owner, not the requisition owner (D70) |
| M7 | Clocks never closed; ran on hold; lateness grew after cancel | `closedAt` on fill/cancel/decline; no start or reminders on hold; lateness stops at close or hold (D77) |
| L1 | Draft offer letter printed with CTC before approval | Draft banner and stamp until the offer-letter approval (D79) |
| L2 | Anyone on the team could explain a delay | Owner only (D79) |
| L3 | Approval map unordered | Oldest first; latest decision per kind wins (D79) |
| L4 | UI offered moves the server refuses | Blind outcome dialog; old ratings don't block; following stages not offered; Hold/Cancel shown to the raiser-manager (D64, D79) |
| L5 | Interview without an application not counted | Latest-application fallback (D52 amended) |
| L6 | DB guard gaps | Status moves restricted; approval clock-start and deadline sanity; clock start stamped by the DB (D72) |
| L7 | Backward moves not meaningful | Any stage move counts (D52) |

## Phase 6 — built and review-fixed (22 Dec 2026), pending CI

Branch `hr-ops/phase-6-dashboards` (after Phase 5, PR #124). Built in 15e8c44b; the review fixes are in the working tree, not committed by the builder. Not merged, not deployed. Decisions D136–D188; owner questions 41–48.

- **Schema** (additive, four new tables): `HrReportSchedule`, `HrReportRun`, `HrRecruitmentCost`, `HrSavedView` (DATA_MODEL). Guards v9: schedules never deleted, runs append-only, costs append-only with one reversal each, and a reversal keeps the original's date, requisition and kind. Down SQL: `migrations/phase-6.down.sql`.
- **Rules** (pure, unit-tested): `dashboards.ts` (42 figures, each with its definition, formula and record ids; the attention panel's 13 rules; HR, recruitment and individual views), `reports.ts` (eleven reports, reconciliation, CSV, schedules, delivery key), `dashboard-query.ts` (filters in the address, ids only), `dashboard-format.ts`.
- **Loaders**: `server/dashboard-data.ts` loads only the facts a page needs, scoped to the viewer's companies (or self and team), with grievances, POSH and conflicts filtered before anything is counted. `server/hire-outcomes.ts` is shared with Phase 5's quality-of-hire page.
- **Jobs**: `server/report-jobs.ts`, called from the five-minute job while `reports` is on. A due schedule is built once for a system viewer scoped to its company, stored with its digest, and announced through the outbox (title and link only). A run that does not reconcile is stored as failed, sends nothing and alerts admins; a report that can't be built is not stored and is retried; a stored run is re-announced (idempotent). The period comes from the scheduled day, and a past period is built as of its end. No backfill beyond 24 hours.
- **Actions**: `hr-ops-dashboard.actions.ts` (dashboards, attention, individual view, drill-down, drill CSV, saved views, thresholds) and `hr-ops-reports.actions.ts` (reports, CSV, save a run, schedules, run history, recruitment costs). Each checks its switch and the viewer's roles on the server, validates input with zod, and logs views and downloads of confidential records.
- **Screens**: `/hr-ops` (HR dashboard when `dashboards` is on, the task list otherwise), `/hr-ops/recruitment/dashboard`, `/hr-ops/attention`, `/hr-ops/me`, `/hr-ops/people/[employeeId]`, `/hr-ops/metrics` (drill-down), `/hr-ops/reports`, `/hr-ops/reports/[key]`, `/hr-ops/recruitment/costs`; CSV at `/api/hr-ops/reports/[key]/csv` and `/api/hr-ops/metrics/csv`. Four menu entries. Existing look; no app-wide change.
- **Tests**: unit — `dashboards.test.ts`, `reports.test.ts`, `dashboard-query.test.ts`, `phase6-review-fixes.test.ts`, the v9 guard test. Integration (CI only): `src/lib/hr-ops/dashboards.integration.test.ts` — AC 17 (ids exist, overdue equals an independent query, every drill-down returns the number's ids), AC 13 (every report reconciles; every report except `hr_compliance`, which has only scorecard KPI parts, has figures checked against independent SQL counts; a stored digest equals a recomputation), role visibility (a department head gets a non-zero candidate count, no records, and no candidate in the dashboard data), cost reversals and dates, scheduler idempotency, retry after a failed build, re-queued deliveries, out-of-audience recipients refused, and sandboxed email.

### Review findings fixed (22 Dec 2026)

Two independent reviews of commit 15e8c44b. Every finding is fixed in the working tree (D173–D188). Guards version 9. No schema change.

| # | Finding | Fix |
|---|---|---|
| R1 | A run that threw was stored FAILED and never retried; the alert said "did not match" | Nothing is stored on an exception, so the next tick retries; one "could not be built" alert per schedule and period; FAILED only for reconcile errors (D173) |
| R2 | Deliveries lost if the process stopped between storing and announcing, or after a P2002 step-aside | An existing OK run is announced again (idempotent outbox key), also after a P2002 (D173) |
| R3 | A run moved past an off day reported the wrong period; a period was lost | The period is counted from the scheduled day (`lastScheduledRun`, `rangeForRun(…, nominalDay)`); Feb 2027 monthly and 16 Jan 2027 weekly cases tested (D174) |
| R4 | Offer approvals without a requisition were hidden or "nobody can decide" | Company and department from the offer's opening (as `offerContext`); approvers resolved with two queries for all approvals (`approverResolver`) (D178 helpers, `approvalPlace`) |
| R5 | Attrition contradicted KPI 11 | One `classifyExit` (latest offboarding journey, D92, D121) used by both (D177) |
| R6 | All-company schedules reached only all-company holders | Holders in any company; a run with no recipients alerts admins (D175) |
| R7 | A late daily run showed "today" for the wrong day | `reportAsOf`: a past period is built as of its end, scheduled and on screen (D176) |
| R8 | No location filter; drill-down and dashboard parsed it differently | Location selector; one `parseFilterDims` for both (D179) |
| R9 | AC 13 evidence checked itself | Independent SQL counts per report; department head asserts success, no records and a count of 1; an "added" event seeded; the scheduler test's clock kept off IST midnight |
| R10 | A reversal could change its date, requisition or kind | Guard requires all three to match; version 9 (D187) |
| A1 | My HR view's CRM compliance tile and its drill-down differed | Owner's employee id on requisition and other user-owned facts; drill links carry both ids (D178) |
| A2 | Report figures were dead links with dashboards off; cost links needed reports | Drill-down and its CSV run under either switch; links to switched-off pages hidden (D182) |
| A3 | View logging gaps | By-source candidates, home attention refs, report table rows, drill-down grouped by type (D181) |
| A4 | Attention buttons with nothing behind them | Escalate and grievance Reassign removed; checklist approvals to `/hr-ops/checklists`; buttons only where the action exists (D184) |
| A5 | `/hr-ops` a dead end for HR executives and recruiters; staff couldn't reach My HR view | Redirect to `/hr-ops/tasks` when the dashboard isn't theirs; "My HR view" in the employee menu (D188) |
| A6 | Department heads received candidate names from the server | Counts only on the server (`countsOnly`, `recruitmentForViewer`), also on the HR dashboard and individual view (D180) |
| A7 | A crafted report key (`constructor`) crashed the page | `z.enum(REPORT_KEYS)`, `isReportKey` with `Object.hasOwn`; CSV route goes through the same check (D187) |
| A8 | Impossible cost dates accepted | Real calendar day, from 1 Jan 2020, not in the future (D185) |
| A9 | Schedules could target roles that can't open the report | Refused in the action, limited in the editor (D186) |
| A10 | Threshold settings ignored the dashboards switch | Management reads while off; others need the switch; only management saves (D183, as D130) |

**Spec gap (10.3):** in-place "Escalate" and "Reassign" on attention items have no server action. Today an item opens the page where the existing action is: Reassign and Comment exist only on the task page; there is no way to reassign a grievance's handler. Building an escalate action (who it goes to, what it records) and grievance reassignment needs owner input — owner question 48.

**Go-live fix (22 Dec 2026, branch `hr-ops/golive-fixes`):** with no Verifier named, CEO/Management covering the company check submitted tasks, are told on submit and see them in Approvals; a named Verifier takes over automatically (D189). Also: approvals page empty state, e-mail switch revalidation, no extension box while an explanation is owed, the reassign notice links to the task list (JOURNEY_AUDIT 1–3, 6, 11, 13, 16).

**Go-live fix S-1 (22 Dec 2026, branch `hr-ops/golive-fixes`):** a grievance is hidden from, and can't be closed or confirmed by, the person it is about or anyone in their reporting line. It goes to the next level up (HR → management, management → CEO), only those handlers are notified, and the CRM admins are alerted if nobody qualifies. Guard v10 backs the close rule (D190). Open in files owned elsewhere: the attention panel and the HR Head's KPI 12 (D190).

**Go-live fix, hiring (22 Dec 2026, branch `hr-ops/golive-fixes`):** "Hiring requests" and "My part in hiring" are in the My HR menu. A Department Head raises a request without an ATS opening: role, company, their department by id, headcount. The server makes the opening, on hold until HR publishes. The requisition keeps the chosen department (new nullable `RecRequisition.departmentId`). Links go to ATS pages only for viewers who can open them. My Work and Approvals show one hiring count (D191–D193; JOURNEY_AUDIT 4, 5, 7, 8, 10). Open in files owned elsewhere: callers of `refLink` must pass the viewer's CRM access; the approvals page label; `dashboards.ts` reads the department from the opening's text.

## Attendance with photo and location — built 22 Dec 2026, branch `hr/attendance-integrity`, not deployed

Switch `attendance_guard`, off by default. See D195. Tests: unit `src/lib/hr/attendance-guard.test.ts` (16) and integration `src/actions/hr-attendance-guard.integration.test.ts` (8). The older punch tests now switch it off for themselves.

## Next

1. Commit the Phase 6 review fixes, push and open a draft PR stacked on the Phase 5 PR (#124); read CI (the integration tests run only there — the new assertions have not run against a database yet).
2. Owner questions in ROADMAP — new: 41–48. None block Phase 7.
3. Phase 7 (release readiness): the release documents in `docs/hr-ops/release/` now cover Phase 6; rehearse the up and down SQL of every phase on a copy with the production schema.

## How to run the tests

```bash
pnpm install --frozen-lockfile && pnpm exec prisma generate
# unit (no database needed)
pnpm exec vitest run --exclude "**/*.integration.test.ts" --exclude "tests/e2e/**" --exclude "**/node_modules/**"
# integration: only against a database whose name ends in _test (CI uses veloria_test)
pnpm exec prisma db push --skip-generate && pnpm exec tsx prisma/bootstrap.ts
pnpm exec vitest run --no-file-parallelism $(git ls-files '*.integration.test.ts')
# e2e: see tests/e2e/README.md
```

Typecheck: never run full-project `tsc` on an 8 GB machine — use a scoped tsconfig that extends `tsconfig.json` with `"include": []` and the changed files plus `src/types/next-auth.d.ts`.

## Not done / limitations

- Integration and e2e baselines come from CI; no local Postgres on the development Mac.
- E2E runs only on pull requests, so its baseline is the run on PR #113's branch, which was merged as `main` @ `0d9a2b04`.
