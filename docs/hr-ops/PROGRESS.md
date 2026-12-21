# HR-ops progress

Resume from this file. Spec: [SPEC.md](SPEC.md) · plan: [ROADMAP.md](ROADMAP.md) · decisions: [DECISIONS.md](DECISIONS.md) · model: [DATA_MODEL.md](DATA_MODEL.md) · audit: [AUDIT.md](AUDIT.md)

| Phase | Status | Branch |
|---|---|---|
| 0 Audit | **Done** 21 Dec 2026 — reviewed, fixes applied, committed | `hr-ops/phase-0-audit` |
| 1 Foundations and tasks | **Done** 21 Dec 2026 — CI green on the HR-ops tests (AC 1, 7, 8, 14) | `hr-ops/phase-1-foundations` |
| 2 Follow-up engine | **Done** 21 Dec 2026 — reviewed, fixes applied; awaiting CI | `hr-ops/phase-2-follow-up` |
| 3 Checklists and daily report | Not started | — |
| 4 Recruitment | Not started | — |
| 5 Quality and scoring | Not started | — |
| 6 Dashboards and reports | Not started | — |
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

## Phase 2 — done (21 Dec 2026), pending CI

Branch `hr-ops/phase-2-follow-up` (stacked on Phase 1), draft PR. Not to be merged without the owner.

- **Engine** (`src/lib/hr-ops/engine.ts`, pure): every spec 4.1 rule — unacknowledged, 24 h / 2 h before (moved into the last working window, skipped if created after, merged when they coincide), overdue, explanation at 2 working hours, escalation at 1/2/3 working days, daily follow-up, leave pause + High/Critical reassignment prompt, approval clocks; overdue time excludes confirmed external dependencies. Rules in `HrOpsReminderRule` with explicit units, editable, versioned, audited (D32).
- **Outbox** (`outbox.ts`, `server/engine-runner.ts`): keyed deliveries, so a double run never double-sends; in-app always, email sandboxed unless explicitly live (D35); quiet hours + daily cap for email (D33); retries with back-off, then FAILED + admin alert; messages re-checked before sending (D36). Escalation semantics D31. Runs every 5 minutes in the fast cron lane under a lease.
- **Delay explanation** (seven questions, append-only, one per deadline): blocks the assignee's status changes until given; a new date becomes an extension request.
- **Screens**: explanation card on the task, `/hr-ops/approvals` (approval centre + own email switch), rules/calendar membership/delivery log in settings, HR tasks in `/my-work` with "Explain the delay".
- **Tests**: unit 4393 passed, 1 pre-existing failure (`stranded-leads`; the fast-lane test was fixed, D34). Integration (CI): `src/lib/hr-ops/engine-runner.integration.test.ts` — AC 2, 3, 4 (incl. manager = CEO across days 1–3), 15 (incl. a held message dropped), 16.
- **Independent review**: PASS WITH FIXES; all 14 required fixes applied (D31–D36).
- `docs/hr-ops/WHATSAPP_TEMPLATES.md`: draft templates for the owner (WhatsApp stays off — open item 3). Down SQL: `migrations/phase-2.down.sql`.

## Next

1. Read CI on the draft PR; fix anything the integration tests reveal.
2. Owner questions in ROADMAP (none block Phase 2).
3. Phase 3 (checklists and the end-of-day report) on a new branch from `hr-ops/phase-2-follow-up`.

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
