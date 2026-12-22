# HR-ops operations runbook

Status: draft for Phase 7, written 21 Dec 2026 against branch `hr-ops/phase-5-scoring` (guards version 6), updated the same day for Phase 6 (`hr-ops/phase-6-dashboards`: dashboards, reports and their scheduled runs), and on 22 Dec 2026 for its review fixes (guards version 9).

## 0. Production facts and who decides

- Production is the pm2 process `veloria-prod` on the cPanel VPS (Next standalone on 127.0.0.1:3010, behind Apache, app.theveloriagrand.com).
- Production deploys **only from `main`, by the owner**, through `/root/vg-safe-deploy.sh`. That script pushes the schema with `prisma db push`, builds, test-starts and swaps the build. It does **not** run `prisma/bootstrap.ts`.
- The database is migrated with `prisma db push` plus `prisma/bootstrap.ts` (raw DDL and the HR-ops triggers). Every HR-ops phase also ships `docs/hr-ops/migrations/phase-N.down.sql`.
- **Owner approval is required for:** merging to `main`, any deploy, any production `db push`, running `bootstrap.ts` or any down SQL on production, setting `HR_OPS_OUTBOUND_LIVE=1`, switching on `outbound`, and any SQL that changes rows (for example marking queued messages skipped). Reading production (the monitoring queries below) is done by the owner or with the owner's say-so.
- Any pm2 reload that uses `--update-env` must pin `HOSTNAME=127.0.0.1 PORT=3010 TZ=UTC` (otherwise Apache answers 503). `vg-safe-deploy.sh` already does this.
- The app reads `.next/standalone/.env`, copied at build. A change to an env variable such as `HR_OPS_OUTBOUND_LIVE` takes effect only after the next deploy.

## 1. How the module runs

### 1.1 Screens and access
- Every screen is under `/hr-ops/*` and loads data only through server actions in `src/actions/hr-ops-*.actions.ts`. The only HR-ops API routes are the two CSV downloads (`/api/hr-ops/reports/<key>/csv`, `/api/hr-ops/metrics/csv`), which call the same actions as the pages.
- Each action starts by checking sign-in and its module switch (`start()` in each actions file), then asks `src/lib/hr-ops/access.ts`. The viewer is built per request from `HrOpsRoleGrant` rows and the org chart (`src/lib/hr-ops/server/context.ts:buildContext`).
- The menu ("HR accountability" under People, `src/config/navigation.ts`) shows to holders of the CRM permission `hr:read`. That is visibility only (DECISIONS D27). Staff without `hr:read` reach their items from notification links and My Work.

### 1.2 The five-minute tick
- Route: `GET /api/cron/fast` (`src/app/api/cron/fast/route.ts`), with `Authorization: Bearer <CRON_SECRET>`. The route holds the lease `job:fast` (4 min). Inside it, `withCronLease("job:hr-ops", 3 min)` runs `runHrOpsTick()` (`src/lib/hr-ops/server/tick.ts`).
- Who calls it:
  - the GitHub Actions workflow `.github/workflows/fast-cron.yml`, every 5 minutes;
  - the `frequent` lane (`/api/cron/frequent`, job `"fast"`), through `runCronLane`, which writes `CronRunLog`.
  - Owner question 11 is still open: confirm on the server which schedule really drives it before go-live.
- If every switch is off, the tick returns `{ skipped: "HR-ops is switched off" }` and does nothing, not even the message drain.
- Steps, in order. Each runs only while its switch is on, and a failing step does not stop the others:

| Step | Switch | What it does |
|---|---|---|
| `tasks` | `tasks` | Follow-up engine: reminders, explanation required, escalations, daily follow-up, approval clocks (`engine-runner.ts:evaluateAll`) |
| `generate`, `auto`, `missed` | `checklists` | Make checklist items for the period, auto-complete what the data proves, mark missed (`server/checklists.ts`) |
| `recurring` | `tasks` | Recurring tasks, one per period |
| `eod` | `eod` | End-of-day reminder, missing, escalation, management summary (`server/eod-runner.ts`) |
| `recruitment` | `recruitment` | Delay and inactivity flags, management clocks, approval reminders, hard-match scan (`server/recruitment.ts`) |
| `hire-reviews` | `hire_reviews` | Hire links, six review milestones, reminders, feedback asks (`server/hire-reviews.ts`) |
| `scorecard` | `scorecard` | Last month's snapshot, from `scorecard.snapshotDay` (default the 3rd, 06:00 IST) (`server/scorecard-jobs.ts`) |
| `integrity` | `integrity` | Five-minute and daily scans (`server/integrity-scan.ts`) |
| `reports` | `reports` | Scheduled reports (`server/report-jobs.ts:runReportSchedules`): seeds the default schedules once if there are none; for each active schedule whose last run time is at most 24 hours ago and not yet stored, builds the report for the schedule's company (the period counted from the scheduled day; a past period as of its end), stores one `HrReportRun` (unique per schedule and period), and queues one in-app (and, if chosen, email) message per recipient — title and link only. A stored run is announced again on later ticks; the outbox key makes that a no-op once queued. A run that does not reconcile is stored as `FAILED`, sends nothing, and alerts admins once ("HR reports: … did not match its records"). A report that can't be built is not stored and is retried next tick; admins are alerted once ("… could not be built"). A run with nobody to send to alerts admins once ("… has nobody to send to") |
| `enqueue`, `drain` | any | Queue the step messages, then send what is due from the outbox |

- If any step fails, the tick throws `HR-ops tick: <step>: <error>; …`. The fast route then reports `results.hrOps = "error: …"` and answers HTTP 500.

### 1.3 The outbox (`HrOpsDelivery`)
- Every message is one row, unique on `dedupeKey` (record + rule + occurrence + recipient + channel). A job that runs twice sends nothing twice.
- Statuses: `QUEUED`, `HELD`, `SENT`, `DELIVERED`, `FAILED`, `SANDBOXED`, `SKIPPED`.
- **In-app** messages are always sent at once and are never held or capped.
- **Email** is sent only when all three hold: `NODE_ENV=production`, the server variable `HR_OPS_OUTBOUND_LIVE=1`, and the switch `outbound` (`engine-runner.ts:outboundLive`). Otherwise the row is stored as `SANDBOXED`.
- For email:
  - messages outside the person's working hours are `HELD`;
  - so are messages past the daily cap (`delivery.dailyCap`, default 20);
  - CRITICAL messages are exempt from both.
- **Failures** retry after 1, 5, 15, 60 and 240 minutes, up to `delivery.maxAttempts` (default 5). Then the row becomes `FAILED`, gets `adminFlaggedAt`, and `reportSystemFailure` raises an "HR-ops messages" alert.
- Just before sending, each message is checked against its record. If the record is already resolved, the row becomes `SKIPPED` ("Resolved before it was sent").
- Each message is also checked against its module's switch (`outbox.ts:deliveryModule`). If that switch is off, the row becomes `SKIPPED` ("The … switch is off"), and the row is kept. Digests are not tied to one module and still go out (D135).
- WhatsApp is not wired for HR-ops. It waits for owner question 3; the draft templates are in `docs/hr-ops/WHATSAPP_TEMPLATES.md`.

### 1.4 Database guards (install themselves)
- `src/lib/hr-ops/db-guards.ts` holds the Postgres triggers (append-only history, times stamped by the database, decided-once rules, no delete or truncate).
- `GUARDS_VERSION` is 10 after the S-1 grievance close guard (Phase 1 = 2, Phase 2 = 3, Phase 3 = 4, Phase 4 = 5, Phase 5 first build = 6, Phase 5 after its review fixes = 7, Phase 6 first build = 8, Phase 6 after its review fixes = 9). The installed version is stored in `HrOpsSetting` key `db.guardsVersion`.
- Ways they get installed:
  - `prisma/bootstrap.ts` always reinstalls them;
  - `ensureHrOpsGuards()` installs them once per server process, before HR-ops work, when the stored version is older. It holds Postgres advisory lock `726100001`, so the 4 pm2 workers can't collide, and has a 30-second timeout.
- Callers of `ensureHrOpsGuards()`:
  - every actions file's `start()`/`admin()`, and `writeHrOpsAudit`;
  - the five-minute tick, before any step (`tick.ts:runHrOpsTick`, D133; SECURITY_REVIEW S-6 fixed).
- A refusal raises an error starting `HROPS_GUARD:`. The action shows "Not allowed: …" and writes an `HrOpsAuditEvent` with `action = 'GUARD_REFUSED'` (`context.ts:explainFailure`).

## 2. Switches: on, off, and in what order

Switches are rows in `HrOpsFlag`; a missing row means off. They are changed on `/hr-ops/settings` → Modules, by an unscoped CEO/Management grant holder (`hr-ops-admin.actions.ts:setHrOpsFlag`). Every change is audited (`FLAG_SET`).

| Key | Turns on | Settings screen |
|---|---|---|
| `tasks` | HR tasks, reminders, escalations, delay explanations, approval centre, recurring tasks | `/hr-ops/settings` (rules, calendars, categories) |
| `outbound` | Real email (also needs `HR_OPS_OUTBOUND_LIVE=1` on production) | — |
| `checklists` | Daily/weekly/monthly checklists | `/hr-ops/checklists/templates` |
| `eod` | End-of-day report and the management summary | `/hr-ops/checklists/templates` (end-of-day settings) |
| `recruitment` | Requisitions, hiring deadlines, management clocks, conflict-of-interest blocks inside the ATS | `/hr-ops/recruitment/settings`, `/bench` |
| `hire_reviews` | Reviews at days 7/15/30/60/90/180 and the new employee's feedback | — |
| `scorecard` | The 13-KPI scorecard, disputes, and `/hr-ops/records` | `/hr-ops/scorecard/settings` |
| `integrity` | Integrity flags | `/hr-ops/integrity` |
| `dashboards` | The HR dashboard at `/hr-ops` (otherwise `/hr-ops` opens the task list), the recruitment dashboard, Management attention, My HR view and team views, and the drill-down behind every number | Thresholds on `/hr-ops/attention` → "The rules and thresholds" (management) |
| `reports` | The eleven reports, CSV and print, the run history, recruitment costs, and the scheduled runs in the tick | Schedules on `/hr-ops/reports` (management) |

### 2.1 Before the first switch (after the owner deploys)
1. **First grant.** A CRM Super Admin may administer HR-ops only while nobody holds an unscoped CEO/Management grant (D29). They grant the owner's CEO grant, and then administer nothing more. Grants are made on `/hr-ops/settings` → Roles; nobody can grant themselves a role after the first.
2. **Other grants.** Management grants the rest: Management, HR Head, HR Executive, Recruiter, Department Head (with its department), Verifier, Auditor. Owner questions 7 and 26. POSH Committee stays empty until the owner names members (question 4).
   - **Grant the Verifier** (the spec names the MD, company-wide) before or soon after switching on `tasks`. Nobody can grant themselves a role, so another unscoped CEO/Management holder makes this grant.
   - **Until then** (D189): CEO and Management covering a task's company check its submitted work. They are told on submit, see it in `/hr-ops/approvals`, and verify or send back from the task page. The assignee never checks their own task. The attention list shows an overdue one as "No Verifier named; management is checking these."
   - **Check:** if a company has neither a Verifier nor CEO/Management covering it, its submitted tasks wait for nobody. The attention list shows them as "nobody can decide it".
3. **Add defaults** on `/hr-ops/settings`: task categories, the HR calendar (10:00–19:00, Sunday off), the Sales calendar (Tuesday off), and the spec 5.2 checklists (owned by HR Head).
4. **Calendars.** Put each employee on the right calendar ("Who works on which calendar").
5. **Auto-verify.** Choose which categories, if any, auto-verify (Task categories).
6. **Trim the checklists.** The spec says start with 5 or 6 daily items (question 18). Switch the others off on `/hr-ops/checklists/templates` before turning `checklists` on.

### 2.2 Order (spec 13 rollout)
1. `tasks`, then watch for one week (section 3).
2. `checklists`, with the trimmed list.
3. `eod`.
4. `outbound`, only after the owner sets `HR_OPS_OUTBOUND_LIVE=1` and deploys. This sends real email: **owner approval**. Until then email stays `SANDBOXED`.
5. `recruitment`. Before switching on:
   - candidates with an offer already accepted can't be hired through the CRM while it is on (question 28) — hire them first;
   - every new offer then needs an approved requisition (question 27).
6. `hire_reviews`. Milestones already past when it is first switched on are skipped (`reviews.startedAt`).
7. `scorecard`. Every month stays shadow until management sets `scorecard.firstLivePeriod` (question 35).
8. `integrity`.
9. `dashboards`, then `reports`. Before `reports`: management opens `/hr-ops/reports` once (this seeds the eleven default schedules, five of them on, in the app only) and checks recipients and times (question 44); record recruitment costs on `/hr-ops/recruitment/costs` before relying on cost per hire.

### 2.3 Switching off
- **Effect.** The module's screens refuse with "… is switched off" and its tick step stops.
- **Data.** Nothing is deleted.
- **Queued messages** already in the outbox for that module are not sent: the next drain (while any other switch is on) marks them `SKIPPED` with "The … switch is off". They are kept, not deleted, and are not sent later: when the switch goes back on, the same reminder (same record, rule and occurrence) is not queued again; later occurrences are (D135).
- **Recruitment off.** Every hook in `server/recruit-hooks.ts` becomes a no-op, and the ATS works as before.

## 3. What to watch

| Signal | Where | Healthy | Act when |
|---|---|---|---|
| Fast lane runs | GitHub → Actions → "Fast cron (speed-to-lead, every ~5 min)" | Green runs every ~5 min; output shows `"hrOps": {…}` | A red run; `"hrOps": "error: HR-ops tick: …"` |
| Lane heartbeat | `CronRunLog` (lane `frequent`, `results->>'fast'`); `/api/health` shows the last `daily` and `frequent` runs | `ok` | `http_500`, or no row for more than its schedule |
| Tick errors | `~/.pm2/logs/veloria-prod-error.log` | — | Lines `[HR_OPS_TICK] <step>`, `[HR_OPS]`, `[HR_OPS_AUDIT]` |
| Overlap | Same log | Rare | `[CRON_LANE_SKIPPED] fast` every run (a stuck lease) |
| Outbox | `/hr-ops/settings` → "Messages (last 7 days)"; SQL below | No `FAILED`; nothing `QUEUED` more than 15 min past due | Any `FAILED`; a backlog |
| Admin alerts | `reportSystemFailure` ("HR-ops messages") | None | Any |
| Guard refusals | `HrOpsAuditEvent` `action = 'GUARD_REFUSED'`; `/hr-ops/integrity` | A few, explained | A burst, or a refusal of a normal action (section 6) |
| Guard version | `HrOpsSetting` `db.guardsVersion` | Equals `GUARDS_VERSION` of the deployed code (10 since the S-1 fix) | Lower after a deploy |

Read-only queries (production, with the owner's approval):

```sql
-- Outbox by status, last 7 days
SELECT status, channel, count(*) FROM "HrOpsDelivery"
WHERE "createdAt" > now() - interval '7 days' GROUP BY 1, 2 ORDER BY 1, 2;

-- Given up (flagged to admins)
SELECT id, kind, "entityType", "entityId", channel, attempts, "lastError", "adminFlaggedAt"
FROM "HrOpsDelivery" WHERE status = 'FAILED' ORDER BY "adminFlaggedAt" DESC LIMIT 50;

-- Backlog: due but not sent (the tick is not running, or the drain is failing)
SELECT count(*) FROM "HrOpsDelivery"
WHERE status IN ('QUEUED','HELD') AND "nextAttemptAt" < (now() AT TIME ZONE 'UTC') - interval '15 minutes';

-- Guard refusals, last 7 days
SELECT "createdAt", "entityType", "entityId", "actorId", reason FROM "HrOpsAuditEvent"
WHERE action = 'GUARD_REFUSED' AND "createdAt" > now() - interval '7 days' ORDER BY "createdAt" DESC;

-- Guard version and switches
SELECT key, value FROM "HrOpsSetting" WHERE key = 'db.guardsVersion';
SELECT key, enabled, "updatedAt" FROM "HrOpsFlag" ORDER BY key;

-- Report runs, last 7 days (FAILED = did not reconcile; nothing was sent)
SELECT "reportKey", "rangeKey", status, cardinality("recipientUserIds") AS recipients, "createdAt"
FROM "HrReportRun" WHERE "createdAt" > now() - interval '7 days' ORDER BY "createdAt" DESC;

-- Active schedules and their last run
SELECT s."reportKey", s.frequency, s.time, s.channels, max(r."runFor") AS last_run
FROM "HrReportSchedule" s LEFT JOIN "HrReportRun" r ON r."scheduleId" = s.id
WHERE s.active GROUP BY 1, 2, 3, 4 ORDER BY 1;

-- Fast lane inside the frequent lane
SELECT "createdAt", status, results->>'fast' AS fast FROM "CronRunLog"
WHERE lane = 'frequent' ORDER BY "createdAt" DESC LIMIT 10;
```

The production database session time zone was UTC as of 16 Dec 2026. Timestamps are stored as UTC.

## 4. Pausing messages

From least to most drastic:

1. **Stop email, keep in-app.** Turn `outbound` off. Email becomes `SANDBOXED` from the next drain. No deploy is needed.
2. **Stop one module's new messages.** Turn that module's switch off. Its queued rows can still drain while another switch is on.
3. **Stop everything HR-ops sends.** Turn every switch off. The tick then skips entirely, including the drain. (Instant in-app notices are delivered by the action itself, `engine-runner.ts` in-app drain, but with all switches off no module action runs.)
4. **Discard what is queued** (owner approval; it overwrites rows, which stay as a record):
   ```sql
   UPDATE "HrOpsDelivery" SET status = 'SKIPPED', "lastError" = 'Paused by owner <date>'
   WHERE status IN ('QUEUED','HELD');
   ```
5. **Remove live email at the source.** The owner removes `HR_OPS_OUTBOUND_LIVE` from the production `.env` and deploys.

Escalations ignore personal email preferences (spec 2.4). Only the steps above stop them.

## 5. Rolling back

### 5.1 Pick the lightest level that works

| Level | What | Data | Approval |
|---|---|---|---|
| L0 Switch off | Turn the module's switch off (section 2.3) | Kept | Management |
| L1 Code fix | Fix forward on a branch, merge, deploy from `main` | Kept | Owner |
| L2 Phase down | Run `phase-N.down.sql`, then deploy `main` without that phase | **Lost** for that phase's tables | Owner, after a backup |

**Never** deploy a `main` whose `prisma/schema.prisma` lacks an HR-ops section while those tables still exist. `prisma db push` would want to drop populated tables:
- it refuses, and the deploy fails;
- forced, it loses data.

Run the phase's down SQL first (L2), or keep the schema section.

### 5.2 L2 procedure (one phase at a time, newest first: 6 → 5 → 4 → 3 → 2 → 1)
1. **Switches off.** Turn off the phase's switches (and every later phase's).
2. **Backup**, with the PG17 client (plain `pg_dump` on the VPS is v10):
   ```bash
   sudo -u postgres /usr/pgsql-17/bin/pg_dump -Fc veloria_live > /var/backups/veloria/veloria_live-pre-hrops-down-N-$(date +%Y%m%d-%H%M).dump
   /usr/pgsql-17/bin/pg_restore --list /var/backups/veloria/<file>.dump | wc -l   # as root; must be non-zero
   ```
   Skip unreadable tables in the `backups` schema with `-T`.
3. **Down SQL.** Run it in one transaction (each file has `BEGIN … COMMIT`):
   ```bash
   psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f docs/hr-ops/migrations/phase-N.down.sql
   ```
4. **Deploy at once.** Deploy, from `main`, a commit that removes that phase's schema section, code, tick steps and nav entries, and sets `GUARDS_VERSION` back (each down file ends with the list). Do not restart pm2 between steps 3 and 4: a new worker running the old code would try to reinstall guards on dropped tables and fail. That fails only HR-ops actions, but avoid it.
5. **Verify.**
   - `db.guardsVersion` equals the new code's `GUARDS_VERSION`;
   - the phase's tables are gone;
   - `prisma db push` reports in sync;
   - HR-ops pages of earlier phases still work.

| Phase | File | Drops | Also | Guards version after |
|---|---|---|---|---|
| 6 | `phase-6.down.sql` | 4 tables (report schedules, report runs, recruitment costs, saved views), 2 functions, 6 triggers | Queued report messages → `SKIPPED`; switches `dashboards`, `reports` and 2 settings removed. `/hr-ops` opens the task list again | 7 |
| 5 | `phase-5.down.sql` | 14 tables (scorecard versions/snapshots, disputes, integrity flags, reviews, appendix, feedback, hire links, probation, exit type, filings, notices, payroll corrections, grievances), 3 enums, 7 functions, 28 triggers | Queued Phase 5 messages → `SKIPPED`; switches `hire_reviews`, `scorecard`, `integrity` and 8 settings removed | 5 |
| 4 | `phase-4.down.sql` | 13 `Rec*` tables, 12 enums, 8 functions, 23 triggers incl. `rec_application_stage_guard` on the ATS's `RecApplication`; 4 nullable ATS columns (`RecCandidate.referralName`, `referredByEmployeeId`, `RecApplication.hrStage`, `RecOffer.selectionReason`) | ATS rows stay; queued `Rec%` messages → `SKIPPED`; switch `recruitment` and 2 settings removed. Remove the hooks from `recruit*.actions.ts` in the deploy | 4 |
| 3 | `phase-3.down.sql` | 9 tables (checklists, end-of-day, recurring tasks), 3 enums, 2 functions, 10 triggers; `HrTask.recurrenceId` | Generated tasks stay (link dropped); queued EOD messages → `SKIPPED`; switches `checklists`, `eod` and 3 settings removed | 3 |
| 2 | `phase-2.down.sql` | `HrDelayExplanation`, `HrNotificationPref`, `HrOpsDelivery` (the outbox), `HrOpsReminderRule`; 2 triggers | Leaves the `outbound` switch row and the `delivery.*`/`approval.dueHours` settings (harmless; removed with Phase 1). Remove the HR-ops step from `cron/fast/route.ts` | 2 |
| 1 | `phase-1.down.sql` | The 13 foundation tables (switches, settings, grants, calendars, audit log, tasks and their history), 6 enums, 7 functions, 12 triggers, sequence `hr_task_code_seq` | Removes the HR-ops audit trail itself | — (marker gone) |

## 6. When something fails

### 6.1 A tick step fails
1. Read the step name from the GitHub Actions output or the `[HR_OPS_TICK] <step>` log line. The other steps kept running.
2. If the error is `relation … does not exist` or a guard error right after a deploy, check `db.guardsVersion`. Open `/hr-ops/settings` as management to install the guards, then confirm the schema push really ran (the tables exist).
3. If one module keeps failing and is sending wrong messages, switch that module off (L0) and pause messages if needed (section 4). Keep the rows: they are the evidence.
4. Rerunning is safe; every write is keyed. Trigger a run from GitHub → Actions → "Fast cron (speed-to-lead, every ~5 min)" → Run workflow.
5. "Another run is in progress" means a lease is held. Leases expire on their own (`job:fast` 4 min, `job:hr-ops` 3 min). Do not delete lease rows.
6. Fix forward on a branch with a test (L1). Ask the owner to deploy.

### 6.2 A message keeps failing
`FAILED` rows carry `lastError`.
- **Email:** check SMTP on `/settings/integrations/health`.
- **Bad address:** fix the user's email.
- **Nothing to fix:** the item stays visible in-app, and the failed row is the record.
- **Resending** means queuing a new message, which is not supported by hand. Do not edit `FAILED` rows back to `QUEUED` without the owner.

### 6.3 A guard refuses a write that looks legitimate
The guards are the spec's rules (no backdating, no edits to closed records, decisions made once, never by the person concerned). Most refusals mean "use the correction path":

| Refused | Correct path |
|---|---|
| Change a deadline | Extension request → management approves |
| Change a completed task | Management reopens it (reason required) |
| Edit a submitted end-of-day report | Append a correction |
| Edit a submitted new-employee review | Add a correction |
| Change a missed checklist item to on time | Not possible; close it late, explain the day |
| Change an exit type twice | Management corrects once, with a note |
| Edit a grievance, filing, dispute or flag after it was decided | Not possible; record a new row, or explain beside it |

If it is a real defect:
1. Find the row in `HrOpsAuditEvent` (`GUARD_REFUSED`, the `reason` is the guard's sentence).
2. Reproduce it in a test.
3. Fix the guard in `db-guards.ts` and raise `GUARDS_VERSION`.
4. The owner deploys. The guards reinstall on their own.

**Do not** `ALTER TABLE … DISABLE TRIGGER` on production. If the owner ever orders it: take a backup, do it in one transaction with the fix, re-enable it before commit, and record it in `HrOpsAuditEvent`. The app's database user owns the tables and technically can do this (owner question 15).

### 6.4 A scheduled report did not reconcile, or did not run
- **Failed.** An admin alert "HR reports: <report> did not match its records" means the run was stored as `FAILED` with its errors (`HrReportRun.reconcileErrors`) and nothing was sent. Open the report on `/hr-ops/reports/<key>` for the same period: if it reconciles now (a record changed during the run), management can "Save run" to keep a good copy. If it still fails, keep the run as evidence and report it as a defect; the figures on screen should not be relied on until fixed.
- **Could not be built.** An admin alert "HR reports: <report> could not be built" means the build threw (the error is in the alert and the pm2 log). Nothing was stored, and every tick retries it until it is 24 hours late; the alert is sent once per schedule and period (`HrOpsAuditEvent` action `RUN_ALERT`). If the retries stop failing, the run appears in the history with no further action.
- **Nobody to send to.** "HR reports: <report> has nobody to send to": the run is stored, but no active user holds the schedule's roles and none is named. Add a recipient on `/hr-ops/reports`; the next period is sent normally.
- **Missing.** A run more than 24 hours late is skipped, never backfilled (D162). Check the tick ran (section 3) and the schedule is on; management can save a run by hand.
- **Messages missing for a stored run.** Each tick within the 24 hours queues any missing message of a stored `OK` run again (D173). After that, a manual "Save run" keeps a copy, but messages are not sent for it.
- **Sent to the wrong people.** Recipients are the live holders of the schedule's roles (for an all-company schedule, in any company; for a company's schedule, that company or all companies), plus named users. Only roles that can open the report can be chosen (D186). Fix the grants or the schedule; the message held only a title and a link, and the link shows each reader only what they may see.

## 7. After every deploy that touches HR-ops
1. Health 200, the sign-in page and its assets load.
2. New tables exist. Count the `Hr%`/`Rec%` tables against MIGRATION_REHEARSAL's expected figures, and check the triggers.
3. After the next five-minute run (or opening `/hr-ops/settings` as management), `db.guardsVersion` = `GUARDS_VERSION`.
4. The next fast-lane run is green, with `hrOps` not an error.
5. Every switch is still as it was before the deploy.
