# CLAUDE.md

## HR-ops build (HR accountability, tasks, scorecard)

- Spec (source of truth): [docs/hr-ops/SPEC.md](docs/hr-ops/SPEC.md)
- Where it stands and what is next: [docs/hr-ops/PROGRESS.md](docs/hr-ops/PROGRESS.md)
- Decisions and why: [docs/hr-ops/DECISIONS.md](docs/hr-ops/DECISIONS.md) · plan: [docs/hr-ops/ROADMAP.md](docs/hr-ops/ROADMAP.md)

## Finance-ops build (payment locks, runs, receipts)

- Spec: [docs/finance-ops/SPEC.md](docs/finance-ops/SPEC.md) · where it stands: [docs/finance-ops/PROGRESS.md](docs/finance-ops/PROGRESS.md) · decisions: [docs/finance-ops/DECISIONS.md](docs/finance-ops/DECISIONS.md)
- Reuses the HR-ops foundations (roles, audit, switches). Behind the `finance_ops` switch, off by default.

Tests:

```bash
pnpm exec vitest run --exclude "**/*.integration.test.ts" --exclude "tests/e2e/**" --exclude "**/node_modules/**"   # unit
# integration — ONLY against a database whose name ends in _test:
pnpm exec prisma db push --skip-generate && pnpm exec tsx prisma/bootstrap.ts
pnpm exec vitest run --no-file-parallelism $(git ls-files '*.integration.test.ts')
# e2e: tests/e2e/README.md
```

Safety rules (spec 0.3):

- Check where you are running first. If it is the production server, work in a separate clone with a separate database.
- `main` deploys to production. Work on a feature branch; ask the owner before merging, deploying, running any production migration, sending real email/WhatsApp/push, deleting or overwriting data, or restructuring employee/user tables.
- Never run against the production database; use synthetic data only — no real salaries, grievances or candidate details in fixtures, logs or commits.
- Outbound messages log instead of send outside production.
- Schema changes are additive and reversible (production uses `prisma db push`; raw DDL lives in `prisma/bootstrap.ts`); never add `@unique` to an existing table. Rehearse each phase's up and down SQL on a copy with the production schema before deploying.
- New modules sit behind feature flags, off by default.
