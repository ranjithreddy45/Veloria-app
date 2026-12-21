# HR-ops progress

Resume from this file. Spec: [SPEC.md](SPEC.md) · plan: [ROADMAP.md](ROADMAP.md) · decisions: [DECISIONS.md](DECISIONS.md) · model: [DATA_MODEL.md](DATA_MODEL.md) · audit: [AUDIT.md](AUDIT.md)

| Phase | Status | Branch |
|---|---|---|
| 0 Audit | **Done** 21 Dec 2026 — reviewed, fixes applied, committed | `hr-ops/phase-0-audit` |
| 1 Foundations and tasks | **Done** 21 Dec 2026 — reviewed, fixes applied; awaiting CI on the draft PR | `hr-ops/phase-1-foundations` |
| 2 Follow-up engine | Not started | — |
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

## Next

1. Read CI on the draft PR; fix anything the integration tests reveal.
2. Owner questions in ROADMAP (none block Phase 2).
3. Phase 2 (follow-up engine) on a new branch from this one.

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
