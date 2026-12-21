# HR-ops acceptance matrix (spec section 14)

As of 21 Dec 2026. Spec §14 requires each AC to have an automated test where possible, plus one end-to-end run with evidence.

**Status key**
- **Proven in CI**: the named integration test passed in GitHub Actions `tests.yml` → job `integration`, against Postgres `veloria_test`, on the PR's branch tip.
  - The PR's job shows red only because of the pre-existing failures listed under AC 18.
  - The HR-ops files are all green.
- **Awaiting CI**: written and passing locally as unit tests, but the database test has not yet run in CI.
- **Built, awaiting review and CI**: Phase 6 code and tests exist in the working tree of `hr-ops/phase-6-dashboards`; unit tests pass locally; the database test has not run in CI.

**CI evidence** (integration job, HR-ops files only):

| Phase | PR | Commit | Run | HR-ops integration files green |
|---|---|---|---|---|
| 1 | #118 | `2eb8847a` | [50812395559](https://github.com/ranjithreddy45/Veloria-app/actions/runs/50812395559) | `db-guards` (6), `hr-ops-task` (10) |
| 2 | #120 | `7796ad13` | [50820842972](https://github.com/ranjithreddy45/Veloria-app/actions/runs/50820842972) | + `engine-runner` (5) |
| 3 | #121 | `b6546d1a` | [50830427216](https://github.com/ranjithreddy45/Veloria-app/actions/runs/50830427216) | + `checklists` (10) |
| 4 | #123 | `c092f3c4` | [50844014855](https://github.com/ranjithreddy45/Veloria-app/actions/runs/50844014855) | + `recruitment` (8) |
| 5 | #124 | `2e2ddedf` | — | `scorecard` (awaiting CI) |
| 6 | not opened yet | working tree | — | `dashboards` (awaiting CI) |

Phase 4 had been expected to still await CI. It is now **proven in CI**: the PR #123 run at `c092f3c4` passed all 8 recruitment integration tests. Re-check if Phase 4 changes again.

**No end-to-end test yet.** There are no HR-ops Playwright tests in `tests/e2e/`. The "one end-to-end run with evidence" that §14 asks for is still to do for every AC: a recorded walk-through on a local or staging copy with synthetic data. The integration tests drive the real server actions and a real database, so they are the closest evidence so far.

## Matrix

File paths are relative to `src/`. Test names are exact (`describe › it`).

| AC | Criterion (short) | Phase | Test file › test name | Status |
|---|---|---|---|---|
| 1 | Management assigns a task; HR is notified | 1 (+2 delivery) | `actions/hr-ops-task.integration.test.ts` › HR-ops tasks through the server actions › "AC 1: management assigns a task and HR is notified (title + link only)" | Proven in CI (#118) |
| 2 | Unacknowledged task → reminder | 2 | `lib/hr-ops/engine-runner.integration.test.ts` › HR-ops follow-up engine (real DB) › "AC 2: an unacknowledged task triggers a reminder — once, however often the job runs"; unit `lib/hr-ops/engine.test.ts` › "AC 2: an unacknowledged task triggers a reminder" › "after 2 working hours, not before" | Proven in CI (#120) |
| 3 | Overdue task requires an explanation | 2 | `engine-runner.integration.test.ts` › "AC 3: an overdue task requires an explanation"; unit `engine.test.ts` › "AC 3: an overdue task requires an explanation" › "overdue notice at the deadline; explanation demanded after 2 working hours overdue" | Proven in CI (#120) |
| 4 | Escalates through the hierarchy; one person at several levels gets one message | 2 | `engine-runner.integration.test.ts` › "AC 4: escalates manager → management → CEO; the manager who is also the CEO never gets two messages at once"; unit `engine.test.ts` › "escalation (spec 4.1, AC 4)" › "one person holding several levels gets one message, at the highest level" | Proven in CI (#120) |
| 5 | Recurring checklist generates; second run creates nothing | 3 | `lib/hr-ops/checklists.integration.test.ts` › HR-ops checklists and end-of-day report (real DB) › "AC 5: generates the day's, week's and month's items — and a second run creates nothing"; "AC 5: daily items only on working days (none on the Sunday off)"; "recurring tasks: one task per period, however often the job runs" | Proven in CI (#121) |
| 6 | Incomplete item stays visible after due date | 3 | `checklists.integration.test.ts` › "AC 6: an incomplete item stays visible as MISSED after its period, and closes only as late" | Proven in CI (#121) |
| 7 | Historical completion can't be altered (UI, API, direct DB update by the app's user) | 1 (+3, 4, 5 guards) | `lib/hr-ops/db-guards.integration.test.ts` › HR-ops database guards (AC 7) › "a completion time is stamped by the database and can never be changed"; "history rows cannot be edited or deleted, even by direct SQL"; "tasks are never deleted, and the original deadline never moves"; "insert: the database sets the clock, not the client"; plus `checklists.integration.test.ts` › "the DB guards: no early 'missed', no changed completion time, no deleting, no new deadline"; `recruitment.integration.test.ts` › "the stage history is append-only, and an application's stage never changes without it"; unit `lib/hr-ops/db-guards.test.ts` › "phase 5 (version 6): guards every new table; snapshots append-only; decisions once, never by the person concerned" | Proven in CI for Phases 1–4; Phase 5 tables awaiting CI |
| 8 | Management can reject and reopen a wrongly completed task | 1 | `hr-ops-task.integration.test.ts` › "AC 8: the assignee can't verify their own task; the verifier completes; management reopens with a reason"; "AC 8: the verifier sends a submission back only with a reason; the submission stays in the history"; unit `lib/hr-ops/task-machine.test.ts` › "only management reopens a completed task, with a reason (AC 8)" | Proven in CI (#118) |
| 9 | Recruitment delays found automatically | 4 | `lib/hr-ops/recruitment.integration.test.ts` › HR-ops recruitment (real DB) › "AC 9: a breached deadline and an inactive requisition are flagged and messaged; running twice creates nothing twice"; unit `lib/hr-ops/recruitment.test.ts` › "milestones, delays and inactivity (AC 9)" | Proven in CI (#123) |
| 10 | Declared referral conflict needs independent approval; conflicted person blocked by the server | 4 | `recruitment.integration.test.ts` › "AC 10: a conflicted person is refused when evaluating — and must declare before evaluating at all"; "AC 10 / open item 1: an unconflicted approver is required; a conflicted MD falls back to another Management holder, else it stays blocked"; unit `recruitment.test.ts` › "fair hiring (spec 6.3, AC 10)" | Proven in CI (#123) |
| 11 | New-employee reviews scheduled at all six milestones | 5 | `lib/hr-ops/scorecard.integration.test.ts` › HR-ops quality of hire (AC 11, real DB) › "a hire from a candidate is linked and gets all six reviews at once; a second run creates nothing"; "an overdue review reminds its owner; attendance and retention fill in; the new employee never sees it; submitted = locked"; unit `lib/hr-ops/quality-of-hire.test.ts` › "AC 11 — reviews scheduled at all six milestones" › "7, 15, 30, 60, 90 and 180 days after joining, owned by the reporting manager, due 23:59 IST" | Awaiting CI |
| 12 | Score recalculates from source records and matches (half points, pass/fail, excluded delays, missing data) | 5 | `scorecard.integration.test.ts` › HR-ops scorecard (AC 12, real DB) › "a seeded month is snapshotted once, and recalculating it from the stored inputs and from the source records matches"; "an upheld dispute makes a new revision (the old stays); the person scored can't decide it"; "only a confirmed integrity flag changes the score, through a new revision; the person concerned explains but never reviews"; unit `lib/hr-ops/scorecard.test.ts` › "AC 12 — a full month recalculated by hand" › "matches the hand calculation: half points, pass/fail, excluded delay, missing data" | Awaiting CI |
| 13 | Reports match the underlying CRM records | 6 | `lib/hr-ops/dashboards.integration.test.ts` › HR-ops reports: every figure reconciles to its records (AC 13, real DB) › "every report reconciles, its ids exist, a few of its figures equal independent SQL counts, and its CSV downloads" (every report but `hr_compliance`, which has only scorecard KPI parts, has figures checked against counts written straight against the tables); › HR-ops report scheduler: idempotent, title and link only (real DB) › "concurrent and repeated ticks make one run and one delivery per recipient and channel; the digest recomputes; email is sandboxed" (also: a failed build is not stored and is retried, a lost delivery is re-queued, the clock is kept off IST midnight); unit `lib/hr-ops/reports.test.ts` › "AC 13: every report reconciles with its records" › one test per report key (`daily_activity` … `repeated_process_exceptions`), "with no records every report still builds and reconciles", "reconcileReport catches a report that no longer matches its records", "the run digest keeps each figure with its sorted record ids"; unit `lib/hr-ops/phase6-review-fixes.test.ts` › "R3: a run moved past a weekly off or holiday reports its own period", "R7: a late or past run is built as of the period's end", "R5: classifyExit is the one exit rule" | Built and review-fixed (D173–D188), awaiting CI |
| 14 | Unauthorised users can't reach confidential HR data (pages, API, exports, links); every role | 1–6 | Tasks: `hr-ops-task.integration.test.ts` › "AC 14: an unrelated employee can neither see nor change the task"; "AC 14: every role without a claim on this task is refused by every action"; "AC 14: the assignee's reporting manager sees the task but cannot act on it"; "AC 14: an auditor reads but cannot change"; "every task action is refused while the module is switched off". Checklists/EOD: unit `lib/hr-ops/access.test.ts` › "checklist items and end-of-day reports (AC 14)". Recruitment: `access.test.ts` › "recruitment reads and pay (M5, D75)". Scorecard: `scorecard.integration.test.ts` › "access: the subject and management see it, someone else doesn't; only the subject sees no shadow rating"; "the new employee never sees their own review"; "a recorded grievance never changes what was raised and closes once; POSH is the committee's only" | Partly proven: tasks in CI (#118); checklists/recruitment unit only; Phase 5 awaiting CI; **open findings S-1, S-2, S-7** (SECURITY_REVIEW.md); dashboards, reports and exports: `dashboards.integration.test.ts` › HR-ops dashboards: role visibility (spec 2.1, real DB) › "a grievance is never shown to the person it is about; POSH only to the committee; codes only; auditors read-only", "a person sees their own view and not someone else's"; › "recruitment costs are append-only: a reversal is the opposite amount, once; only cost roles read them" (awaiting CI) |
| 15 | Completed tasks stop reminders | 2 | `engine-runner.integration.test.ts` › "AC 15: a completed task generates no more reminders — and a held one is dropped"; unit `engine.test.ts` › "AC 15: completed, cancelled and submitted tasks send nothing to the assignee" | Proven in CI (#120) |
| 16 | Failed notifications retried and logged | 2 | `engine-runner.integration.test.ts` › "AC 16: a failed message is retried with back-off, then flagged to admins"; unit `engine.test.ts` › "delivery policy (spec 2.4)" › "backs off and keys every message uniquely" | Proven in CI (#120) |
| 17 | Every dashboard metric traces to its source records | 6 | `lib/hr-ops/dashboards.integration.test.ts` › HR-ops dashboards: every number opens exactly its records (AC 17, real DB) › "the HR dashboard's ids all exist, overdue equals an independent query, and every drill-down returns the same ids"; "the recruitment dashboard's ids exist; a department head sees the candidate count but not the candidates" (a seeded "added" event makes the count 1; the department head's drill-down succeeds with no records, and the dashboard data sent to them holds no candidate); unit `lib/hr-ops/phase6-review-fixes.test.ts` › "A1: the individual view and its drill-down count the same requisitions", "R8: the dashboard and the drill-down read the same filter", "A6: a department head gets candidate counts, never names or ids"; unit `lib/hr-ops/dashboards.test.ts` › "AC 17: every dashboard metric traces to its source records" › "for MD", "for MGMT_A", "for HR_HEAD", "for HR_EXEC", "for RECRUITER", "for AUDITOR", "for DEPT_HEAD", "for EMPLOYEE", "for MANAGER"; "with no data every metric is zero or empty and still traces"; "traceErrors catches a number that does not match its records"; › "drill-down links" › "round-trips the filters and opens exactly the counted records", "opens one group or the previous period's list" | Built and review-fixed (D173–D188), awaiting CI |
| 18 | Existing functionality still works: Phase 0 baseline, no new failures | all | Baseline in AUDIT.md §7 | See below |

## AC 18: regression against the Phase 0 baseline

**Baseline** (`main` @ `0d9a2b04`, AUDIT.md §7):
- Unit: 2 failures:
  - `lib/crm/stranded-leads.test.ts`;
  - `app/api/cron/fast/route.test.ts`, fixed in Phase 1 (D34), so the baseline is now 1.
- Integration: 4 failing files:
  - `acq-pipeline`, `invoice-cancel`, `portal-guest`, `sales-quotation`.
- E2E: 4 failing tests (run 50802163705).

| Phase | Unit (CI) | Integration (CI) | New failures? |
|---|---|---|---|
| 1 (#118) | 2 failed / 4367 passed: stranded-leads + fast route (fixed in Phase 2's run) | 4 files failed (the baseline four) / 17 passed | None |
| 2 (#120) | 1 failed / 4393: stranded-leads | Same baseline four / 18 passed | None |
| 3 (#121) | 1 failed / 4417: stranded-leads | Same baseline four / 19 passed | None |
| 4 (#123) | 1 failed / 4467: stranded-leads | Same baseline four / 20 passed | None |
| 5 | to run | to run | — |
| 6 | to run | to run | — |

**Notes**
- `acq-pipeline` fails with 1 test in the baseline and in Phase 2, and with 2 tests in Phases 1, 3 and 4. It is not an HR-ops file and fails as a whole file in the baseline. It looks flaky: confirm before release.
- E2E (`chromium` job) is red on every HR-ops PR. Compare its failing list with the baseline's four before calling AC 18 met. This has not been done in this document.

## Still to do before the completion report
1. Phase 5 PR → CI green for `scorecard.integration.test.ts`. Update AC 7 (Phase 5 tables), AC 11, AC 12 and AC 14.
2. Phase 6 PR → CI green for `dashboards.integration.test.ts`. Update AC 13, AC 14 (exports) and AC 17.
3. Fix SECURITY_REVIEW S-1 (grievance visibility) with an integration test. Add per-role integration tests for HR records, and for checklists/EOD.
4. One recorded end-to-end walk-through per AC on a local or staging copy with synthetic data. Store the evidence paths here.
5. Compare the e2e failures with the baseline (AC 18).
