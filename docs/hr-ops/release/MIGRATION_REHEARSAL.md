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

## 5. Results

Date: 22 Dec 2026  Rehearsed by: Claude (agent run for the owner)  Production structure dump: **not used — stand-in, see below**  Postgres version: 17.12 (local Homebrew, 127.0.0.1:55432, database `hrops_rehearsal_test`)

### 5.1 Stand-in for the production structure (read first)

The owner's schema-only dump (2.1) was not available, and production was not touched. The baseline was built the way production is built: `prisma db push --skip-generate` of `origin/main`'s `prisma/schema.prisma` (c0b64a24), then `origin/main`'s own `prisma/bootstrap.ts`. That bootstrap was run from a scratch copy of `main` (`bootstrap.ts`, `seed-templates.ts` and `main`'s `src/` via `git archive`), so it is `main`'s code and not the branch's. It does not install HR-ops guards. Its two dynamic imports (`src/lib/ops/beo-content`, `src/lib/dedup/unique-guards`) are byte-identical on `main` and on every phase branch. It used the shared generated client (the Phase 6 schema). This is safe because HR-ops adds no column to any table that bootstrap writes. The handbook PDF row was not seeded, because the scratch folder has no `public/`. That does not matter for HR-ops.

**This part proves the migrations against `main`'s declared schema only.** The run against the real production structure, which the owner's dump made possible later the same night, is in 5.5.

Other adaptations: no branch was checked out. Each phase's schema, bootstrap, `db-guards.ts` and down file came from `git show`/`git archive` of its branch into a scratch folder. `prisma generate` was never run, and every push used `--skip-generate`. For each phase, guards were installed through the production lazy path: that phase's own `ensureHrOpsGuards()` from its scratch `db-guards.ts`. The plan was run for all six phases: up 1→6, down 6→1, re-up 1→6. This replaces the plan's steps 1–12 with Phase 6 included in line. Synthetic rows were loaded into existing tables before the first up: 1 LegalEntity, 1 Department, 4 User, 3 Employee, 2 RecJobOpening, 4 RecCandidate, 4 RecApplication and 2 RecOffer. All use fake names, phones `90000000xx`/`9000000101+` and `@example.test` emails. No HR-ops tables were touched.

Raw logs, snapshots, the diff SQL and the scripts are in `/private/tmp/claude-501/s/942701901536/scratchpad/rehearsal/` (`out/` holds the evidence; `lib.sh`, `up.sh`, `downstep.sh` and `run-guards.ts` are the scripts). The snapshots hold structure, counts and md5 fingerprints only, no rows.

### 5.2 Expected figures, re-taken from the branch tips

Section 1 was written before the Phase 5 review fixes and before Phase 6. These are the figures at the tips that were rehearsed, taken from each branch's `HR_OPS_GUARD_SQL` and `schema.prisma` (cumulative HR-ops totals):

| Phase | Tip | Guards ver | Tables | Enums | Triggers | Functions |
|---|---|---|---|---|---|---|
| 1 | `hr-ops/phase-1-foundations` 2eb8847a | 2 | 13 | 6 | 12 | 7 (+ `hr_task_code_seq`) |
| 2 | `hr-ops/phase-2-follow-up` 7796ad13 | 3 | 17 | 6 | 14 | 7 |
| 3 | `hr-ops/phase-3-checklists` b6546d1a | 4 | 26 | 9 | 24 | 9 |
| 4 | `hr-ops/phase-4-recruitment` c092f3c4 | 5 | 39 | 21 | 47 | 17 |
| 5 | `hr-ops/phase-5-scoring` 08cc7063 | **7** (section 1 says 6) | 53 | 24 | 75 | 24 |
| 6 | `hr-ops/phase-6-dashboards` 4aa251ba | **9** | 57 | 24 | 81 | 26 |

### 5.3 Step results

Up = `db push` plus the lazy guard install. Down = `psql -f phase-N.down.sql`. Each down was followed by a residue `migrate diff` against the previous phase's schema, a `db push` of that schema (all said "already in sync") and that phase's `ensureHrOpsGuards` (all no-ops, version already right). Object counts are cumulative HR-ops objects over the baseline, as found / expected.

| Step | Branch @ commit | Duration | Diff reviewed (check 1) | Tables | Enums | Triggers | Functions | Guards ver | Existing counts unchanged | ATS fingerprint unchanged | Tests | Result | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 Baseline (main) | origin/main @ c0b64a24 | push 1.70 s | B0: empty ("This is an empty migration") | — | — | — | — | none | n/a | n/a | n/a | PASS | known drift: **none**. Prisma 6.19 ignores bootstrap's partial and expression unique indexes (`Booking_active_slot_key`, `Vendor_name_lower_key`, `Vendor_phone_norm_uniq`, `Vendor_email_lower_uniq`, `HallOwner_phone_norm_uniq`, `HallOwner_email_lower_uniq`). Stand-in, see 5.1 |
| U1 Up P1 | phase-1 @ 2eb8847a | 0.80 + 0.34 s | 13 tables, 6 types, 14 idx, 3 unique idx (all on new tables), 13 FKs (from new tables); no DROP/ALTER COLUMN | 13/13 | 6/6 | 12/12 | 7/7 | 2/2 | yes | yes | schema only; CI #118 | PASS | `HrOpsSetting` = 1 row (marker). The first guard run failed because the scratch runner could not resolve `@prisma/client`; that was a harness path problem, not the migration. It passed after a node_modules link was added |
| U2 Up P2 | phase-2 @ 7796ad13 | 0.78 + 0.28 s | 4 tables, 4 idx, 3 unique idx (new tables); no ALTER | 17/17 | 6/6 | 14/14 | 7/7 | 3/3 | yes | yes | schema only; CI #120 | PASS | |
| U3 Up P3 | phase-3 @ b6546d1a | 0.78 + 0.28 s | 9 tables, 3 types, 7 unique idx (new tables); `HrTask ADD COLUMN "recurrenceId"` + its FK (HR-ops' own table) | 26/26 | 9/9 | 24/24 | 9/9 | 4/4 | yes | yes | schema only; CI #121 | PASS | |
| U4 Up P4 | phase-4 @ c092f3c4 | 0.82 + 0.29 s | 13 tables, 12 types, 8 unique idx (new tables); on existing tables only the 4 nullable `ADD COLUMN`s (`RecCandidate.referralName`, `.referredByEmployeeId`, `RecApplication.hrStage`, `RecOffer.selectionReason`); no FK or index on existing tables | 39/39 | 21/21 | 47/47 | 17/17 | 5/5 | yes | yes (ids and row contents) | schema only; CI #123 | PASS | `rec_application_stage_guard` on `RecApplication` present |
| U5 Up P5 | phase-5 @ 08cc7063 | 0.80 + 0.30 s | 14 tables, 3 types, 9 unique idx (new tables); no ALTER on existing tables | 53/53 | 24/24 | 75/75 | 24/24 | 7/7 | yes | yes | schema only; CI #124 | PASS | |
| U6 Up P6 | phase-6 @ 4aa251ba | 0.80 + 0.30 s | 4 tables, 2 unique idx (new tables), 1 FK (new table) | 57/57 | 24/24 | 81/81 | 26/26 | 9/9 | yes | yes | **all 7 HR-ops integration files, 58/58 passed** | PASS | Trigger and function names after every up match that branch's `HR_OPS_GUARD_SQL` exactly |
| D6 Down P6 | phase-6 file | 0.04 s | residue: none | 53/53 | 24/24 | 75/75 | 24/24 | 7/7 | yes¹ | yes | schema only | PASS | Before the down, the tests had left rows in every HR-ops table. `dashboards`/`reports` flags deleted |
| D5 Down P5 | phase-5 file | 0.04 s | residue: none | 39/39 | 21/21 | 47/47 | 17/17 | 5/5 | yes¹ | yes | schema only | PASS | |
| D4 Down P4 | phase-4 file | 0.04 s | residue: none | 26/26 | 9/9 | 24/24 | 9/9 | 4/4 | yes¹ | yes; ATS rows survive, 4 columns gone | schema only | PASS | `rec_application_stage_guard` gone |
| D3 Down P3 | phase-3 file | 0.04 s | residue: none | 17/17 | 6/6 | 14/14 | 7/7 | 3/3 | yes | yes | schema only | PASS | `HrTask.recurrenceId` gone |
| D2 Down P2 | phase-2 file | 0.03 s | residue: none | 13/13 | 6/6 | 12/12 | 7/7 | 2/2 | yes | yes | schema only | PASS | As expected, the `outbound` flag and the `delivery.maxAttempts` setting stay until Phase 1's down |
| D1 Down P1 | phase-1 file | 0.04 s | residue: none | 0/0 | 0/0 | 0/0 | 0/0 | none | yes | yes | — | PASS | Structure is identical to the baseline: tables, columns, indexes, enums, sequences, triggers and functions |
| R1–R6 Re-up 1–6 | same tips | 1.01–1.08 s per phase (push + guards) | each re-up diff byte-identical to the first up's | 57/57 | 24/24 | 81/81 | 26/26 | 9/9 (2,3,4,5,7,9 on the way) | yes | yes | **58/58 passed (7 files)** | PASS | Guards reinstalled themselves at each phase. Function and trigger bodies are identical (md5) to the first Phase 6 install |

¹ The only rows a down changed are in its own HR-ops settings tables, as the plan says: `HrOpsFlag` 8→6 (P6), 6→3 (P5), 3→2 (P4), and `HrOpsSetting` 3→2 (P5). No table outside the phase changed its count, and the `.ats` and synthetic-row fingerprints were identical across every down.

**Additional checks.**
- **Function bodies.** After every down, the remaining functions and triggers are byte-identical (md5 of `pg_get_functiondef`/`pg_get_triggerdef`) to what that earlier phase installs on its own. So a later phase leaves no changed function body behind, and no remaining function names a dropped table.
- **Bootstrap reruns.** Rerunning each phase's `bootstrap.ts` after its up changed no HR-ops object or row. It only added 2 `ActivityLog` rows each time. That is `main`'s own behaviour: the manual-apply `contact_phone`/`contact_email` unique-guard checks are logged on every run. It is not HR-ops.
- **One-shot deploy.** A one-shot `migrate diff` from `main`'s schema to Phase 6's, which is how production would get it, has 57 `CREATE TABLE`s, 24 `CREATE TYPE`s, and indexes only on new tables. On existing tables it holds only the four nullable `ADD COLUMN`s, with no DROP and no ALTER COLUMN. File: `out/oneshot-main-to-p6.diff.sql`.

### 5.4 Go / no-go per criterion (section 4)

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Diffs | **GO** | Every up diff, and the one-shot main→P6 diff, holds only HR-ops objects plus the four nullable ATS columns. There is no drop, no column change, and no unique index on an existing table |
| 2 | Ups | **GO** | Every `db push` completed without `--accept-data-loss`. Guards installed through `ensureHrOpsGuards` (the lazy path) at every phase |
| 3 | Counts | **GO** | Every count matches the branch tips (5.2). Section 1 is out of date for Phase 5 (guards 7, not 6) and Phase 6 (57/24/81/26, guards 9) |
| 4 | Existing tables | **GO** | No existing table's count changed at any up or down. The ATS id and row fingerprints never changed |
| 5 | Tests | **GO, with a scope note** | 58/58 at full Phase 6 and again after the re-up. Intermediate points were checked by schema inspection only, because the shared client is Phase 6. Each phase's own tests are green in CI on #118, #120, #121, #123 and #124. **#125 (Phase 6) is being re-run and must be green** |
| 6 | Downs | **GO** | All six downs committed with no residue: `migrate diff` was empty and every push said "already in sync". The earlier phases' triggers, functions and their bodies were intact |
| 7 | Timing | **GO** | Ups 1.01–1.14 s and downs 0.03–0.04 s on the copy, against a 60 s limit. Tables are near-empty. The Phase 4 down's `DROP COLUMN` on the three ATS tables takes a brief exclusive lock |

**Rehearsal verdict on the stand-in: GO.** For the production-schema run and the deployment verdict, see 5.5.

### 5.5 Production schema run (22 Dec 2026)

**Input.** The owner's session took a schema-only `pg_dump` of `public` from production with `--no-owner --no-privileges`. It has 384 tables, no `COPY` lines, and no HR-ops tables. It was restored with `psql`, `ON_ERROR_STOP` off, into a fresh `hrops_rehearsal_test` (local PostgreSQL 17.12, the same version as the dump). The restore took 0.96 s. Its only error was `ERROR: schema "public" already exists` (dump line 26), which is harmless because a new database already has `public`. No extension or role was needed. The dump's only psql meta-commands are `\restrict`/`\unrestrict`.

**Drift between production and `main` (c0b64a24).**
- **Prisma's view.** `prisma migrate diff --from-url <restored prod> --to-schema-datamodel <main schema.prisma>` gives an empty migration. Every modelled table, column, type, default, index and foreign key in production matches `main`.
- **`_prisma_migrations` table.** Production has this one table that `main`'s schema does not model: Prisma's old migrate history, with 8 columns and a primary key. Prisma ignores it, and HR-ops neither touches nor depends on it.
- **Finance ledger guard.** Production has the finance ledger guard, which the app installs lazily: function `fin_assert_entry_balanced()` and constraint trigger `fin_balance_check` on `FinJournalLine`. It is not an HR-ops table. The up and down leave it untouched, and its definition was byte-identical after the full down.
- **Bootstrap indexes.** Production has the same bootstrap-made indexes as the stand-in: `Booking_active_slot_key`, `Vendor_name_lower_key`, `Vendor_phone_norm_uniq`, `Vendor_email_lower_uniq`, `HallOwner_phone_norm_uniq` and `HallOwner_email_lower_uniq`. The contact guards are manual-apply and absent, as in the stand-in. Apart from `_prisma_migrations_pkey`, production's index list is identical to the stand-in's.
- **Tables HR-ops touches or depends on.** No drift was found in `User`, `Employee`, `LegalEntity`, `Department`, `RecJobOpening`, `RecCandidate`, `RecApplication`, `RecOffer`, `RecInterview`, `ActivityLog`, `Notification` or `AttendanceRecord`. Their columns and indexes match the stand-in exactly, and production has no CHECK constraints anywhere.

**Synthetic rows.** These are the same rows as before (`synthetic.sql`): 1 LegalEntity, 1 Department, 4 User, 3 Employee, 2 RecJobOpening, 4 RecCandidate, 4 RecApplication and 2 RecOffer. All are fake.

**One-shot up, main → Phase 6** (this worktree's `prisma/schema.prisma`, identical to `hr-ops/phase-6-dashboards` 4aa251ba).
- **The diff applied** (`migrate diff` from the restored production copy, taken before the push). It has 57 `CREATE TABLE`, 24 `CREATE TYPE`, 74 `CREATE INDEX` and 32 `CREATE UNIQUE INDEX`, all on new tables. It has 42 `ALTER TABLE`: 39 add foreign keys from new tables, and 3 add the four nullable columns `RecCandidate.referralName`, `RecCandidate.referredByEmployeeId`, `RecApplication.hrStage` and `RecOffer.selectionReason`. `HrTask.recurrenceId` is created inside `CREATE TABLE "HrTask"`, because the table is new in production. There are **0** `DROP`, `ALTER COLUMN`, `ALTER TYPE` or `RENAME` statements, and no index, constraint or foreign key on an existing table. The statement set is identical to the stand-in's one-shot diff; only the order of two `ALTER`s differs.
- **`db push --skip-generate`:** 1.06 s, "Your database is now in sync". There was no prompt and no `--accept-data-loss`. The snapshot comparison shows nothing removed or changed in production's existing objects.
- **Lazy guards (`ensureHrOpsGuards`):** 0.46 s, version null → **9**. The HR-ops counts over the production baseline are 57 tables, 24 enums, 81 triggers and 26 functions. The trigger and function names are exactly those in Phase 6's `HR_OPS_GUARD_SQL`.
- **Existing tables.** No existing table's row count changed through the push and guards. The ATS id and synthetic-row fingerprints are identical.
- **Current `prisma/bootstrap.ts`.** It ran in 1.12 s and logged "HR-ops database guards ensured". It touched no HR-ops object or row, and the guard version stayed 9. On this empty copy it created its one-time rows (admin login, stages, templates, SOPs, handbook and so on), which production already has. A second run changed only `ActivityLog` (+2, `main`'s contact duplicate-check log). That shows it is idempotent.

**Tests.** All 7 HR-ops integration files passed, **58/58**, after the first up. They passed again, **58/58**, after the re-up.

**Full down, Phase 6 → Phase 1.** Each phase's own down file was used.

| Down | Time | Guards after | HR-ops objects left (tables/enums/triggers/functions) | Residue (`migrate diff`, then push) | Other tables |
|---|---|---|---|---|---|
| P6 | 0.08 s | 7 | 53/24/75/24 | none; "already in sync" | only `HrOpsFlag` −2 (its own keys) |
| P5 | 0.04 s | 5 | 39/21/47/17 | none | only `HrOpsFlag` −3, `HrOpsSetting` −1 |
| P4 | 0.05 s | 4 | 26/9/24/9 | none | only `HrOpsFlag` −1; ATS rows kept, 4 columns gone |
| P3 | 0.03 s | 3 | 17/6/14/7 | none | unchanged |
| P2 | 0.04 s | 2 | 13/6/12/7 | none | unchanged |
| P1 | 0.05 s | none | 0/0/0/0 | none | unchanged |

After each down, the remaining HR-ops triggers, functions and enums, and their bodies (md5), are identical to that earlier phase's own install. No remaining function refers to a dropped table.

**After the full down, the database is byte-identical to production's structure.** A fresh `pg_dump --schema-only --no-owner --no-privileges -n public` of it differs from `prod-schema.sql` only in the two "Dumped by … (Homebrew)" banner lines. `migrate diff` against `main` is empty.

**Re-up.** The one-shot up was repeated. Its diff has the same statements as the first; the push took 3.62 s and guards 2.39 s (to version 9), slower only because the machine was busy with other work. Function and trigger bodies are identical to the first up, no existing table's count changed, and 58/58 tests passed.

**Deployment verdict on the production structure: GO.** All seven section 4 criteria hold against the real production schema:
1. **Diffs:** HR-ops objects plus the four nullable ATS columns only.
2. **Ups:** no data-loss flag or prompt; guards installed through the lazy path.
3. **Counts:** match the tips.
4. **Existing tables:** unchanged.
5. **Tests:** 58/58, twice.
6. **Downs:** clean, leaving production's structure byte-identical.
7. **Timing:** every step under 4 s.

Conditions that remain before deploying:
- CI is green on #125.
- The owner gives approval below.
- A backup is taken before release (see the backup notes).
- All HR-ops feature flags stay off at first, as the spec says.

Evidence: `/private/tmp/claude-501/s/942701901536/scratchpad/rehearsal/out-prod/`. It includes `b0.diff.sql`, `up1.diff.sql`, `restore.err`, `after-full-down.schema.sql` and `after-full-down.vs-prod.diff`, plus every snapshot and log.

Decision: GO / NO-GO ______ (owner) Date ______
