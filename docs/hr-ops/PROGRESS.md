# HR-ops progress

Resume from this file. Spec: [SPEC.md](SPEC.md) · plan: [ROADMAP.md](ROADMAP.md) · decisions: [DECISIONS.md](DECISIONS.md) · model: [DATA_MODEL.md](DATA_MODEL.md) · audit: [AUDIT.md](AUDIT.md)

| Phase | Status | Branch |
|---|---|---|
| 0 Audit | **Done** 21 Dec 2026 — reviewed, fixes applied, committed | `hr-ops/phase-0-audit` |
| 1 Foundations and tasks | **In progress** — backend done, screens partly built | `hr-ops/phase-1-foundations` |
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

## Phase 1 — in progress (21 Dec 2026)

Done and committed:
- Schema (additive, 297 lines, no change to existing columns): flags, settings, retention, role grants, work calendars, append-only audit, task categories, `HrTask` + events, evidence, extensions, exclusions.
- Pure, unit-tested rules in `src/lib/hr-ops/`: `calendar.ts` (spec 2.2), `task-machine.ts` (spec 3.2), `access.ts` (roles/scope, verifier ≠ assignee), `duplicates.ts` (spec 3.3). 45 unit tests pass.
- `db-guards.ts`: Postgres triggers (append-only history/audit, DB-stamped completion times that can't be changed, deadline moves only with extension +1, cancelled tasks frozen) installed from `prisma/bootstrap.ts` and lazily per process (D26 below). AC 7 integration test `db-guards.integration.test.ts` (runs in CI on `veloria_test`, skipped locally). Down SQL: `migrations/phase-1.down.sql`.
- Server actions: `src/actions/hr-ops-task.actions.ts` (list, detail, create with duplicate warning, status changes incl. auto-verify, updates, evidence, extension request/decision, reassign, comments; in-app notifications title + link only) and `src/actions/hr-ops-admin.actions.ts` (flags, grants, categories, calendars, `ensureHrOpsDefaults`). Scoped tsc clean.

Work in progress (committed as WIP, not yet typechecked):
- `src/lib/hr-ops/labels.ts`, `src/app/(dashboard)/hr-ops/page.tsx`, `hr-ops/tasks/page.tsx`, `tasks/_components/hr-tasks-views.tsx` (list/board/calendar/timeline), `tasks/_components/new-task-dialog.tsx`.

Still to do for Phase 1:
1. Task detail page `hr-ops/tasks/[id]` (status buttons from `can.next`, note dialog for transitions in `HR_TASK_NEEDS_NOTE`, progress update, evidence upload with `readImageAsDataUrl`, extension request/decision, reassign, comment, history timeline).
2. Settings page `hr-ops/settings` (flags, grants add/revoke, categories incl. auto-verify, calendars, "Seed defaults" button).
3. Navigation: top-level nav item "HR accountability" → `/hr-ops/tasks`, icon `ClipboardList`, permissions `["hr:read"]`, placed after Recruitment; `SECTIONS["/hr-ops/tasks"] = "People"` in `app-sidebar.tsx`; module `"hr-ops"` in `src/config/modules.ts` (section People, hue amber, icon ClipboardList); add `"/hr-ops"` to `INTERNAL_ROUTES` in `middleware.ts`. Run `src/config/modules.test.ts`.
4. Scoped tsc + eslint on all HR-ops files; full unit suite (baseline: 2 pre-existing failures only).
5. Phase 1 reviewer agent against spec §2, §3 and AC 1, 7, 8, 14; fix; update DECISIONS (D26 lazy guard install; D27 nav visibility via `hr:read`); push branch; open a draft PR so CI runs the integration test. Do not merge or deploy.

## Next

1. Owner answers the questions in ROADMAP → Owner questions (none block Phase 1).
2. Phase 1 on a new branch from this one: flags, grants + `hrOpsCan`, calendar service, append-only audit with triggers, `HrTask` state machine and views.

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
