# HR-ops migration rehearsal (up and down, Phases 1–6; Phase 6 in step 12)

Spec 0.3: "Rehearse up and down on a copy with the production schema." Phase 7 must rehearse before the owner decides on deployment.

**Rules for this rehearsal**
- **Database.** A separate local database whose name ends in `_test` (here `veloria_rehearsal_test`). Never production, never `veloria_test` while CI or someone else is using it.
- **Production's part.** The only thing taken from production is its **structure** (`pg_dump --schema-only`), with no rows. Making that dump reads production, so the owner runs it or approves it.
- **Data.** Synthetic only: the rows the repo's seed and the HR-ops integration tests create. No real salaries, grievances or candidates.
- **Where.** Work in a separate clone or worktree, not in a folder other sessions are using.
- **Shell.** Run in `bash`. In zsh, `$var:s…` and unquoted word-splitting behave differently.

## 1. What each phase adds (the expected figures)

Counts are what each phase adds over the state before it. Cumulative HR-ops totals are in brackets.

| Phase | Branch (tip) | Guards version | New tables | New enums | New columns on existing tables | New triggers | New functions |
|---|---|---|---|---|---|---|---|
| 1 | `hr-ops/phase-1-foundations` (2eb8847a) | 2 | 13 [13] | 6 [6] | — | 12 [12] | 7 [7] + sequence `hr_task_code_seq` |
| 2 | `hr-ops/phase-2-follow-up` (7796ad13) | 3 | 4 [17] | 0 [6] | — | 2 [14] | 0 [7] |
| 3 | `hr-ops/phase-3-checklists` (b6546d1a) | 4 | 9 [26] | 3 [9] | `HrTask.recurrenceId` (HR-ops' own table) | 10 [24] | 2 [9] |
| 4 | `hr-ops/phase-4-recruitment` (c092f3c4) | 5 | 13 [39] | 12 [21] | `RecCandidate.referralName`, `RecCandidate.referredByEmployeeId`, `RecApplication.hrStage`, `RecOffer.selectionReason` (all nullable); trigger `rec_application_stage_guard` on `RecApplication` | 23 [47] | 8 [17] |
| 5 | `hr-ops/phase-5-scoring` (9e9549a1 + review fixes) | 6 | 14 [53] | 3 [24] | — | 28 [75] | 7 [24] |
| 6 | to come | 7 | 4 planned (`HrReportSchedule`, `HrReportRun`, `HrRecruitmentCost`, `HrSavedView`) | — | — | — | — |

Trigger and function counts were taken from each branch's `HR_OPS_GUARD_SQL` (`src/lib/hr-ops/db-guards.ts`), and table/enum counts from each branch's `prisma/schema.prisma`. The table names are listed in `docs/hr-ops/migrations/phase-N.down.sql` and DATA_MODEL.md.

**Use the branch tips at rehearsal time.** Phase 5 review fixes will land on top. Re-take the counts if a phase changes after this document, with this one-liner from a checkout of the branch:

```bash
pnpm exec tsx -e 'const g=require("./src/lib/hr-ops/db-guards");const t=g.HR_OPS_GUARD_SQL.filter(s=>/CREATE OR REPLACE TRIGGER/.test(s));console.log("version",g.GUARDS_VERSION,"triggers",t.length)'
```

## 2. Set-up

### 2.1 Production structure (owner, on the VPS)

```bash
sudo -u postgres /usr/pgsql-17/bin/pg_dump --schema-only --no-owner --no-privileges -n public veloria_live \
  > /root/db-backups/veloria_live-schema-$(date +%Y%m%d).sql
grep -c '^COPY ' /root/db-backups/veloria_live-schema-*.sql      # must print 0: no rows
grep -c 'CREATE TABLE public."HrTask"' /root/db-backups/veloria_live-schema-*.sql   # must print 0: HR-ops not yet in production
```

Copy the file to the rehearsal machine, for example `scp billionevents:/root/db-backups/veloria_live-schema-YYYYMMDD.sql ~/hrops-rehearsal/`.

### 2.2 Rehearsal database and safety check (rehearsal machine, PostgreSQL 17 like production; 14 or later is required)

```bash
mkdir -p ~/hrops-rehearsal/out && cd ~/hrops-rehearsal
export DATABASE_URL="postgresql://$USER@localhost:5432/veloria_rehearsal_test"
export OUT=~/hrops-rehearsal/out
export NODE_ENV=test

assert_test_db() {   # refuse anything that is not a *_test database
  local db; db=$(psql "$DATABASE_URL" -Atc 'select current_database()') || return 1
  [[ "$db" == *_test ]] || { echo "REFUSING: database is $db"; return 1; }
}

createdb veloria_rehearsal_test
assert_test_db && psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f veloria_live-schema-YYYYMMDD.sql
```

If the restore stops on a missing extension, run `CREATE EXTENSION <name>;` in `veloria_rehearsal_test` and restore again into a fresh database.

### 2.3 Code checkout (a separate worktree)

```bash
git -C <repo> fetch origin
git -C <repo> worktree add --detach ~/hrops-rehearsal/app origin/main
cd ~/hrops-rehearsal/app && pnpm install --frozen-lockfile
```

To move to a phase:

```bash
use_phase() {   # $1 = branch, e.g. hr-ops/phase-2-follow-up
  git checkout --detach "origin/$1" && pnpm install --frozen-lockfile && pnpm exec prisma generate
}
```

### 2.4 Snapshot helper (run at every checkpoint)

```bash
snap() {   # $1 = label, e.g. p1-up
  assert_test_db || return 1
  psql "$DATABASE_URL" -At -v ON_ERROR_STOP=1 > "$OUT/$1.counts" <<'SQL'
SELECT format('SELECT %L || E''\t'' || count(*) FROM public.%I', table_name, table_name)
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name
\gexec
SQL
  psql "$DATABASE_URL" -At -c "SELECT tgrelid::regclass || E'\t' || tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1" > "$OUT/$1.triggers"
  psql "$DATABASE_URL" -At -c "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' ORDER BY 1" > "$OUT/$1.functions"
  psql "$DATABASE_URL" -At -c "SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e' ORDER BY 1" > "$OUT/$1.enums"
  psql "$DATABASE_URL" -At -c "SELECT table_name || '.' || column_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1" > "$OUT/$1.columns"
  psql "$DATABASE_URL" -At -c "SELECT value FROM \"HrOpsSetting\" WHERE key = 'db.guardsVersion'" > "$OUT/$1.guards" 2>/dev/null || echo none > "$OUT/$1.guards"
  # identity of the ATS rows Phase 4 touches (ids only, synthetic)
  psql "$DATABASE_URL" -At -c "SELECT 'RecCandidate', count(*), md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM \"RecCandidate\" UNION ALL SELECT 'RecApplication', count(*), md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM \"RecApplication\" UNION ALL SELECT 'RecOffer', count(*), md5(coalesce(string_agg(id, ',' ORDER BY id), '')) FROM \"RecOffer\"" > "$OUT/$1.ats"
}
compare() {   # $1 = before label, $2 = after label: lists only what changed
  for k in counts triggers functions enums columns guards ats; do echo "== $k"; diff "$OUT/$1.$k" "$OUT/$2.$k"; done
}
```

`.counts` lines with only the count changed mean rows changed. Lines added or removed mean tables were added or dropped.

### 2.5 Helpers for up and down

```bash
up_diff() {   # $1 = label; the SQL that db push is about to run
  assert_test_db && pnpm exec prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script > "$OUT/$1.diff.sql"
  grep -nE '^(DROP|ALTER TABLE .* (DROP|ALTER COLUMN))' "$OUT/$1.diff.sql"   # review every hit
  grep -nE 'CREATE UNIQUE INDEX' "$OUT/$1.diff.sql"                          # only on new tables
  grep -nE '^ALTER TABLE' "$OUT/$1.diff.sql" | grep -vE 'ADD CONSTRAINT .*_fkey'  # only the listed new columns
}
push_and_guard() {   # the production path: db push, then the lazy guard install the app does
  assert_test_db || return 1
  time pnpm exec prisma db push --skip-generate
  pnpm exec tsx -e 'const {PrismaClient}=require("@prisma/client");const {ensureHrOpsGuards}=require("./src/lib/hr-ops/db-guards");const p=new PrismaClient();ensureHrOpsGuards(p).then(()=>p.$disconnect()).then(()=>console.log("guards ensured"))'
}
down() {   # $1 = phase number
  assert_test_db && time psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "docs/hr-ops/migrations/phase-$1.down.sql"
}
hrops_tests() {   # integration tests of the phases present ($@ = files)
  assert_test_db && pnpm exec vitest run --no-file-parallelism "$@"
}
P1T="src/lib/hr-ops/db-guards.integration.test.ts src/actions/hr-ops-task.integration.test.ts"
P2T="$P1T src/lib/hr-ops/engine-runner.integration.test.ts"
P3T="$P2T src/lib/hr-ops/checklists.integration.test.ts"
P4T="$P3T src/lib/hr-ops/recruitment.integration.test.ts"
P5T="$P4T src/lib/hr-ops/scorecard.integration.test.ts"
```

Run the down SQL from a checkout of the phase being removed. The files sit on its branch; Phase 5's file is current in `hr-ops/phase-5-scoring`.

## 3. Steps

### Step 0: baseline at `main`
Production will be at `main` just before HR-ops is merged, so the baseline is the production structure brought to `main`.

```bash
use_phase main   # (origin/main)
up_diff b0       # B0: what main itself would change on production; NOT HR-ops
```

- **Check.** `b0.diff.sql` holds only changes from main's own unreleased commits, or nothing.
- **Stop if not.** If it drops or alters anything, stop and show the owner: that is a separate main release to rehearse on its own.
- **Known noise.** Indexes made by `bootstrap.ts` and not described in `schema.prisma` (for example `Booking_active_slot_key`, `Vendor_name_lower_key`) can appear as `DROP INDEX` in every diff. List them here once as **known drift**, and ignore exactly those lines in later steps.

```bash
push_and_guard 2>/dev/null; pnpm exec tsx prisma/bootstrap.ts   # main's own bootstrap: its one-time rows (admin login, stages, templates)
NODE_ENV=test pnpm exec tsx prisma/seed.ts || echo "seed skipped"   # optional synthetic demo rows; refuses in production
snap s0
```

The `ensureHrOpsGuards` call fails harmlessly on `main` (there is no HR-ops code yet). Ignore it here.

### Steps 1–5: up, one phase at a time
For N = 1 to 5, with branch B(N) from the table in section 1, and P(N)T the test list:

```bash
use_phase B(N)
up_diff pN-up          # review; see check 1
push_and_guard         # db push + guards (production path)
snap pN-up
compare <previous> pN-up        # previous = s0 for N=1, else p(N-1)-tests
hrops_tests $P(N)T     # synthetic rows into existing and new tables; all must pass
snap pN-tests
pnpm exec tsx prisma/bootstrap.ts && snap pN-boot && compare pN-tests pN-boot   # bootstrap is idempotent: no difference
```

Checks after each up:
1. **Diff.** `pN-up.diff.sql` contains only:
   - `CREATE TYPE`/`CREATE TABLE`/`CREATE INDEX` for the phase's own objects;
   - foreign keys from them;
   - for N=3, `ALTER TABLE "HrTask" ADD COLUMN "recurrenceId"` and its index and foreign key;
   - for N=4, the four nullable `ADD COLUMN`s on `RecCandidate`/`RecApplication`/`RecOffer`.

   It must not contain a `DROP` (other than known drift), an `ALTER COLUMN`, or a `CREATE UNIQUE INDEX` on an existing table.
2. **Push.** `db push` finished without asking for `--accept-data-loss`.
3. **New objects.** `compare` shows exactly the phase's new tables, enums, columns, triggers and functions, matching section 1. New tables show as lines added in `.counts`, each with count 0, except `HrOpsSetting` at Phase 1, which holds 1 row: the guard marker.
4. **Guard version.** `pN-up.guards` = the version in section 1.
5. **Existing tables.** No existing table's count changed between the previous snapshot and `pN-up`. The `.ats` lines are identical (N=4 adds columns, not rows).
6. **Tests.** `hrops_tests` passes. Every refusal they expect comes from the triggers just installed.
7. **Bootstrap.** Rerunning `bootstrap.ts` changes nothing.

### Steps 6–10: down, newest first (5 → 1)
For N = 5 down to 1:

```bash
use_phase B(N)           # the phase being removed, for its down file
snap pN-before-down
down N                   # one transaction; ON_ERROR_STOP
snap pN-down
compare pN-before-down pN-down
use_phase B(N-1)         # main for N=1
pnpm exec prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script > "$OUT/pN-down.residue.sql"
push_and_guard           # must be a no-op: "already in sync"; guards already at that version
snap pN-down-push && compare pN-down pN-down-push
[ N -gt 1 ] && hrops_tests $P(N-1)T   # the earlier phases still work
```

Checks after each down:
1. **The file.** It ran to `COMMIT` with no error.
2. **Phase objects gone.** All of the phase's tables, enums, triggers and functions are gone. For N=3, `HrTask.recurrenceId` is gone. For N=4, the four ATS columns and `rec_application_stage_guard` are gone.
3. **Earlier phases intact.** Their triggers and functions are exactly as in `p(N-1)-boot.triggers` / `.functions`.
4. **Guard version.** `pN-down.guards` is N for N = 2–5, and `none` after Phase 1 (the settings table is dropped).
5. **Other tables.** No table outside the phase changed its count. The rows the down files change are in `HrOpsDelivery` (queued rows set to `SKIPPED`), `HrOpsFlag` and `HrOpsSetting`. `.ats` is identical, so ATS rows survive Phase 4's down.
6. **No residue.** `pN-down.residue.sql` holds only known drift, and the `db push` makes no change. **Expected leftover rows, not schema:** after Phase 2's down, the `outbound` row in `HrOpsFlag` and the `delivery.dailyCap`, `delivery.maxAttempts`, `approval.dueHours` rows in `HrOpsSetting` remain until Phase 1's down.
7. **Earlier tests.** The earlier phases' integration tests pass.

### Step 11: up again after the full down
Repeat steps 1–5 from the state after Phase 1's down. Then run the whole list:

```bash
use_phase hr-ops/phase-5-scoring && hrops_tests $P5T
```

This proves a phase can be reinstalled after a rollback, and that the guards reinstall on their own.

### Step 12 (Phase 6, built 21 Dec 2026)
Add Phase 6 to section 1 and repeat the up/down pair for it on `hr-ops/phase-6-dashboards`: `phase-6.down.sql`, guards version 9 up (8 before the review fixes) and 7 after the down, the four tables (`HrReportSchedule`, `HrReportRun`, `HrRecruitmentCost`, `HrSavedView`), and the `dashboards`/`reports` switches. Its test file is `src/lib/hr-ops/dashboards.integration.test.ts`.

### Step 13: clean up
```bash
assert_test_db && dropdb veloria_rehearsal_test
git -C <repo> worktree remove ~/hrops-rehearsal/app
```

Keep `$OUT` (structure and counts only, no rows) as evidence. Attach it to the completion report.

## 4. Go / no-go

**GO** only if every one of these holds:
1. **Diffs.** Every up diff contains only HR-ops objects and the five listed nullable columns: no drop, no column change and no unique index on an existing table.
2. **Ups.** Every up completes without `--accept-data-loss`, and guards install through the lazy path (`ensureHrOpsGuards`), as in production.
3. **Counts.** After every step, the object counts and guard version match section 1.
4. **Existing tables.** No existing table's row count changes at any up or down, and the ATS id fingerprints never change.
5. **Tests.** Every integration test passes after every up, after every down for the phases that remain, and after the re-up.
6. **Downs.** Every down commits, leaves no schema residue beyond known drift, and leaves the earlier phases' triggers intact.
7. **Timing.** Each up and each down takes under 60 seconds on the copy. Record the times; the Phase 4 down briefly locks three ATS tables.

**NO-GO**, stop and report to the owner, on any of:
- a failed command;
- an unexpected object in a diff;
- a changed count on an existing table;
- a leftover trigger, function, type or column;
- a test failure that does not also fail on CI for the same commit.

## 5. Results (fill in)

Date: ______  Rehearsed by: ______  Production structure dump: `veloria_live-schema-________.sql`  Postgres version: ______

| Step | Branch @ commit | Duration | Diff reviewed (check 1) | Tables | Enums | Triggers | Functions | Guards ver | Existing counts unchanged | ATS fingerprint unchanged | Tests | Result | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 Baseline (main) | | | B0: | — | — | — | — | none | n/a | n/a | n/a | | known drift: |
| 1 Up P1 | | | | /13 | /6 | /12 | /7 | /2 | | | P1T | | |
| 2 Up P2 | | | | /17 | /6 | /14 | /7 | /3 | | | P2T | | |
| 3 Up P3 | | | | /26 | /9 | /24 | /9 | /4 | | | P3T | | |
| 4 Up P4 | | | | /39 | /21 | /47 | /17 | /5 | | | P4T | | |
| 5 Up P5 | | | | /53 | /24 | /75 | /24 | /6 | | | P5T | | |
| 6 Down P5 | | | residue: | /39 | /21 | /47 | /17 | /5 | | | P4T | | |
| 7 Down P4 | | | residue: | /26 | /9 | /24 | /9 | /4 | | | P3T | | |
| 8 Down P3 | | | residue: | /17 | /6 | /14 | /7 | /3 | | | P2T | | |
| 9 Down P2 | | | residue: | /13 | /6 | /12 | /7 | /2 | | | P1T | | |
| 10 Down P1 | | | residue: | /0 | /0 | /0 | /0 | none | | | — | | |
| 11 Re-up 1–5 | | | | /53 | /24 | /75 | /24 | /6 | | | P5T | | |
| 12 Up/down P6 | | | | | | | | /7 | | | | | |

Decision: GO / NO-GO ______ (owner) Date ______
