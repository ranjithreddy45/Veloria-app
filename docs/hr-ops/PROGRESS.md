# HR-ops progress

Resume from this file. Spec: [SPEC.md](SPEC.md) · plan: [ROADMAP.md](ROADMAP.md) · decisions: [DECISIONS.md](DECISIONS.md) · model: [DATA_MODEL.md](DATA_MODEL.md) · audit: [AUDIT.md](AUDIT.md)

| Phase | Status | Branch |
|---|---|---|
| 0 Audit | **Done** 21 Dec 2026 — reviewed, fixes applied, committed | `hr-ops/phase-0-audit` |
| 1 Foundations and tasks | Not started | — |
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
