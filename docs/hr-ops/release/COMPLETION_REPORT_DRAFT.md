# HR accountability module: completion report (DRAFT)

> **Draft.** Finish it after Phase 6's independent review, and after the Phase 5 and Phase 6 PRs' CI runs. Then copy it to `docs/hr-ops/COMPLETION_REPORT.md` (spec §15).
>
> Sections marked **[to complete]** depend on that work. Written 21 Dec 2026 against `hr-ops/phase-5-scoring` @ `9e9549a1` (pre-review); Phase 6 sections added the same day from `hr-ops/phase-6-dashboards` (working tree).

## 0. Summary

- **Phases built.** Phases 0–6 of the HR accountability module are built on stacked feature branches. Phase 6 awaits its independent review.
- **Live status.** Nothing is merged or deployed. Every module sits behind a switch that is off by default, and email stays in sandbox until the owner turns it on.
- **Proven so far.** The database integration tests for Phases 1–4 pass in CI. Phases 5 and 6 await CI.
- **Before go-live:**
  - grievance visibility finding (S-1): fixed (D190); its integration test runs in CI with the others;
  - answer the 36 owner questions (§10);
  - run the migration rehearsal on a copy of the production schema;
  - get the owner's go-ahead for each deploy and switch.

### Phases delivered

| Phase | What | Branch | PR | Status |
|---|---|---|---|---|
| 0 | Audit, baseline | `hr-ops/phase-1-foundations` | [#118](https://github.com/ranjithreddy45/Veloria-app/pull/118) | Done (AUDIT.md) |
| 1 | Foundations: roles, switches, settings, audit log, calendars, HR tasks, database guards | `hr-ops/phase-1-foundations` | #118 (draft) | CI integration green |
| 2 | Follow-up engine: reminders, explanations, escalations, approval centre, message outbox | `hr-ops/phase-2-follow-up` | [#120](https://github.com/ranjithreddy45/Veloria-app/pull/120) (draft) | CI integration green |
| 3 | Checklists, end-of-day report, recurring tasks | `hr-ops/phase-3-checklists` | [#121](https://github.com/ranjithreddy45/Veloria-app/pull/121) | CI integration green |
| 4 | Recruitment accountability (requisitions, band deadlines, management clocks, fair hiring) | `hr-ops/phase-4-recruitment` | [#123](https://github.com/ranjithreddy45/Veloria-app/pull/123) | Reviewed (19 fixes); CI integration green |
| 5 | Quality of hire, HR scorecard, integrity flags, HR records | `hr-ops/phase-5-scoring` | to open | Under independent review; CI pending |
| 6 | Dashboards and reports | `hr-ops/phase-6-dashboards` | to open | Built; awaiting independent review and CI |
| 7 | Release readiness | — | — | This folder (`docs/hr-ops/release/`) |

## 1. Features implemented

All behind the `HrOpsFlag` switches; a missing row means off.

**Phase 1** (switch `tasks`)
- Role grants (`HrOpsRoleGrant`, scoped by company, department and location).
- An append-only audit log (`HrOpsAuditEvent`), settings (`HrOpsSetting`) and working calendars (`HrWorkCalendar`, `HrWorkCalendarMember`).
- HR tasks (`HrTask`, codes from `hr_task_code_seq`): nine statuses, history, evidence, extensions, verifier, exclusions.
- Screens: `/hr-ops`, `/hr-ops/tasks`, `/hr-ops/tasks/[id]`, `/hr-ops/settings`.
- Database guards (Postgres triggers) so history can't be edited, times come from the database, and the original deadline never moves.

**Phase 2** (switches `tasks`, `outbound`)
- Rules engine in working time (`HrOpsReminderRule`): acknowledge reminder, 24 h and 2 h before due, overdue, explanation after 2 working hours, escalation to manager, management and CEO at 1, 2 and 3 working days, daily follow-up, approval clocks.
- Delay explanations (`HrDelayExplanation`).
- Approval centre (`/hr-ops/approvals`).
- Message outbox (`HrOpsDelivery`) with dedupe, quiet hours, daily cap, back-off and admin flag.
- Per-person email preference (`HrNotificationPref`).
- My Work listing.

**Phase 3** (switches `checklists`, `eod`)
- Daily, weekly and monthly checklists generated from templates, with auto-complete from data, missed items kept visible, verification, and missed-day explanations.
- End-of-day report: generated, submitted, locked, with appended corrections, a 19:00 due time, escalation and a 19:30 management summary.
- Recurring tasks.
- Screens: `/hr-ops/checklists`, `/hr-ops/checklists/templates`, `/hr-ops/eod`.

**Phase 4** (switch `recruitment`)
- Requisitions with band deadlines (`RecBandPolicy`) and the 16-stage hiring spine mapped onto the ATS.
- Stage history, delay and inactivity flags, and management clocks excluded from HR's lateness.
- Declarations, hard-match conflicts, independent evaluators, blind scorecards, approvals (skip, budget, above band, department head, offer letter) and the bench.
- Hooks into the existing ATS actions.
- Screens: `/hr-ops/recruitment`, `/[id]`, `/approvals`, `/my-part`, `/bench`, `/settings`.

**Phase 5** (switches `hire_reviews`, `scorecard`, `integrity`)
- New-employee reviews at 7/15/30/60/90/180 days, and the new employee's feedback at 30 and 90.
- Quality of hire (`/hr-ops/reviews`, `/reviews/quality`).
- The 13-KPI HR Head scorecard with versions, monthly snapshots, shadow months, disputes and revisions (`/hr-ops/scorecard`, `/scorecard/settings`).
- Integrity flags (`/hr-ops/integrity`).
- HR records for KPI facts: statutory filings and notices, payroll corrections, exits, probation, grievances and POSH (`/hr-ops/records`).

**Phase 6** (switches `dashboards`, `reports`; DECISIONS D136–D172)
- One metric registry of 42 figures; every number carries the ids of the records it counted and opens exactly them (`/hr-ops/metrics`, AC 17).
- The HR dashboard (`/hr-ops`), the recruitment dashboard (`/hr-ops/recruitment/dashboard`), Management attention (`/hr-ops/attention`: 13 rules, ranked by impact then age, each with its rule, responsible person, latest explanation and a recommendation), My HR view (`/hr-ops/me`) and team views (`/hr-ops/people/[employeeId]`). Filters for period, company, department, person and priority; saved views.
- The eleven reports (`/hr-ops/reports`, `/hr-ops/reports/[key]`) with previous-period comparison, CSV that Excel opens, print, a run history, and schedules that deliver a title and a link; each run is checked against its records before it is sent (AC 13).
- Recruitment costs for cost per hire (`/hr-ops/recruitment/costs`), append-only with reversals.
- Tables `HrReportSchedule`, `HrReportRun`, `HrRecruitmentCost`, `HrSavedView`; guards version 9 (after the review fixes, D173–D188).

## 2. Features tested

- **Unit tests**: unit-test files under `src/lib/hr-ops/`, including Phase 6's `dashboards.test.ts`, `reports.test.ts` and `dashboard-query.test.ts`. The full unit suite on the Phase 6 working tree: 4722 passed, 1 pre-existing failure (`stranded-leads`).
- **Integration tests** against a real Postgres database:
  - `src/lib/hr-ops/db-guards.integration.test.ts`
  - `src/actions/hr-ops-task.integration.test.ts`
  - `src/lib/hr-ops/engine-runner.integration.test.ts`
  - `src/lib/hr-ops/checklists.integration.test.ts`
  - `src/lib/hr-ops/recruitment.integration.test.ts`
  - `src/lib/hr-ops/scorecard.integration.test.ts`
  - `src/lib/hr-ops/dashboards.integration.test.ts`
- **E2E**: no HR-ops end-to-end tests yet. **[to complete]**
- **Details**: ACCEPTANCE_MATRIX.md.

## 3. Results with evidence per acceptance criterion

Summary of ACCEPTANCE_MATRIX.md (exact test names there):

| AC | Status | Evidence |
|---|---|---|
| 1, 8 | Proven in CI | #118, run 50812395559 |
| 2, 3, 4, 15, 16 | Proven in CI | #120, run 50820842972 |
| 5, 6 | Proven in CI | #121, run 50830427216 |
| 7 | Phases 1–4 proven in CI; Phase 5 tables awaiting CI | runs above + 50844014855 |
| 9, 10 | Proven in CI | #123, run 50844014855 |
| 11, 12 | Awaiting CI | Phase 5 PR |
| 13, 17 | Built; awaiting CI | `dashboards.integration.test.ts` and unit `reports.test.ts` / `dashboards.test.ts` (Phase 6 PR) |
| 14 | Partly proven (tasks in CI); S-1 fixed (D190), S-2 and S-7 fixed (D129, D134) | SECURITY_REVIEW.md |
| 18 | No new failures through Phase 4 (unit and integration); e2e comparison still to do | ACCEPTANCE_MATRIX §AC 18 |

**[to complete]**: one recorded end-to-end walk-through per AC (spec §14), and the Phase 5 and 6 runs.

## 4. Existing issues resolved

- **D34.** `src/app/api/cron/fast/route.test.ts` failed on `main` because its lease mock lacked `withCronLease`. Fixed in Phase 1; the baseline went from 2 to 1 failure.
- **Q10.** The unauthenticated `/api/health/email?test=` sender (D21, AUDIT §2) was reported, and is being fixed separately in [#117](https://github.com/ranjithreddy45/Veloria-app/pull/117) (open, not part of HR-ops).
- **[to complete]**: any others found in Phases 5–6.

## 5. Remaining limitations

**Security (SECURITY_REVIEW.md)**
- **S-1 (high). Fixed (D190).** A grievance is hidden from, and can't be closed by, the person it is about or anyone in their reporting line. It goes to the next level up, and the CRM admins are alerted if nobody can take it. A database guard (v10) backs the close rule.
- **S-2.** Views of confidential records are not logged.
- **S-3.** The person scored records their own KPI facts.
- **S-4.** Filing proof is not type-checked and can't be opened.
- **S-5.** CRM permissions widen recruitment access.
- **S-6.** The tick doesn't install new guards.
- **S-7.** Department heads can't raise requisitions.
- **S-8.** POSH committee members who are not management don't see POSH items in the attention panel (they follow them on the records page).

**Not built**
- No WhatsApp or push for HR-ops (Q3).
- No .xlsx or server-made PDF: Excel opens the CSV, and PDF is the browser's print (D153, question 42).
- No HR-ops e2e tests.

**Navigation**
- Menu entries need CRM `hr:read`. Managers, interviewers and new employees reach their items from links and My Work.
- My Work has no count for reviews due or flags to explain.

**By design, until the owner answers**
- **Guards.** They stop the application, but the database owner role can still disable them (Q15).
- **Messages after a switch-off.** Messages already queued for a switched-off module still drain while another switch is on (RUNBOOK §2.3).
- **Openings without a requisition** have no deadlines (Q22), and offers on them are refused while `recruitment` is on (Q27).
- **Scorecard shadow.** The scorecard stays shadow until `scorecard.firstLivePeriod` is set (Q35).

**Operations**
- Which cron drives the five-minute tick on the server is unconfirmed (Q11).
- The fast lane through GitHub Actions does not write `CronRunLog`.

## 6. Integrations needing configuration

| What | Where | Who |
|---|---|---|
| Real HR-ops email | `HR_OPS_OUTBOUND_LIVE=1` in the production `.env` (read from `.next/standalone/.env`, so it needs a deploy) + switch `outbound` | Owner |
| SMTP | Already live for the CRM; HR-ops uses the same sender | — |
| Five-minute tick | `/api/cron/fast` with `CRON_SECRET`, from `.github/workflows/fast-cron.yml` and/or the `frequent` lane; confirm (Q11) | Owner |
| WhatsApp | Not wired; templates drafted in `docs/hr-ops/WHATSAPP_TEMPLATES.md`; needs AiSensy templates + number (Q3) | Owner |
| Role grants | `/hr-ops/settings` → Roles (CEO, Management, HR Head, HR Executive, Recruiter, Department Head with its department, Verifier, Auditor, POSH Committee) | Management |
| Calendars, checklists, bands, scorecard settings | `/hr-ops/settings`, `/hr-ops/checklists/templates`, `/hr-ops/recruitment/settings`, `/hr-ops/scorecard/settings` | Management |

## 7. Production readiness

**Not ready to switch on yet. Ready to rehearse.**

**Prerequisites in order:**
1. Phase 5 review fixes and CI green.
2. Phase 6 reviewed and CI green (built).
3. S-1 fixed (done, D190; S-2 and S-7 also done).
4. Migration rehearsal (MIGRATION_REHEARSAL.md) passes the go/no-go.
5. Owner answers §10, or accepts the defaults.
6. Owner merges the stack to `main` and deploys via `/root/vg-safe-deploy.sh`, with every switch still off.
7. Switch on per RUNBOOK §2, one module at a time, watching each for a week.

**Safety properties already in place:**
- schema additive only (one nullable column on HR-ops' own `HrTask`, four nullable columns on ATS tables, no `@unique` on existing tables);
- a down script for each phase;
- switches off by default;
- email sandboxed outside production;
- guards install themselves;
- synthetic data only in tests.

## 8. Rollback

**Lightest first** (RUNBOOK §5):
- switch the module off and keep the data;
- fix forward;
- or `docs/hr-ops/migrations/phase-N.down.sql`, run newest first (5 → 1), after a backup, followed straight away by a deploy of `main` without that phase.

**Never** deploy a schema without HR-ops models while HR-ops tables still hold rows.

**Phase 6:** `phase-6.down.sql` drops the four Phase 6 tables, their guards, the two switches and two settings, and skips queued report messages. Switching `dashboards` and `reports` off is enough to stop it without dropping anything.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Grievance exposure (S-1) | Fixed (D190); guard v10 installs itself on the first HR-ops action after deploy |
| Message noise on switch-on (backlog of overdue items) | Switch on one module at a time; email stays off until `outbound`; daily cap 20 |
| Guards not installed after a deploy (S-6) | Open `/hr-ops/settings` after each deploy; check `db.guardsVersion` |
| Tick not running (Q11) | Watch GitHub Actions "Fast cron" and the outbox backlog query (RUNBOOK §3) |
| Owner role can disable guards (Q15) | Audit log; consider a non-owner app role later |
| Shared ATS behaviour changes when `recruitment` is on (offers need requisitions; pre-switch accepted offers) | Q27/Q28; hire pending candidates first |
| Scores used as decisions too early | Shadow until `scorecard.firstLivePeriod`; scores inform decisions only (spec 8) |

## 10. Owner questions and the defaults built

| # | Question | Built default |
|---|---|---|
| 1 | Unconflicted approver when the MD is conflicted | Another Management grant; none → approval stays blocked |
| 2 | Charter scoring gap defaults (spec 8.1) | Two-part KPIs: each part half the points. Half-point bands: interviews per offer >4 and ≤5; payroll corrections exactly 1; voluntary attrition >4% and ≤6%. KPI 2 uses the last three months when fewer than 3 hires reach day 90 |
| 3 | WhatsApp number for internal alerts | In-app and email only |
| 4 | POSH Internal Committee members | None; POSH type locked |
| 5 | Data retention periods | Keep everything |
| 6 | Separate HR task list (`HrTask`) instead of CRM tasks | Separate, shown together in My Work |
| 7 | Who holds Verifier, CEO and Management grants | Nobody until granted; verifications wait, flagged |
| 8 | Duplicate employee tables (`FinEmployee`, `StaffProfile`) | Left untouched; HR-ops uses `Employee` only |
| 9 | Hard-coded Sat/Sun weekly offs in leave and payroll | Left untouched (payroll impact) |
| 10 | Fix the unauthenticated `/api/health/email?test=` sender | Fix immediately, separately (PR #117 open) |
| 11 | Which cron runs on the server | Check before go-live |
| 12 | Production schema rule: `db push` vs migrations | `db push`, plus explicit up/down SQL |
| 13 | Separate role-grant table and delivery outbox | Built as recorded; reversible exceptions |
| 14 | May HR-ops read production to count duplicate employee rows | Not read |
| 15 | Run the app as a non-owner database role | App keeps the owner role; guards stop the app, not the owner |
| 16 | Escalation when one person holds several levels | One message per step |
| 17 | Set `HR_OPS_OUTBOUND_LIVE=1` and turn on `outbound` | Email logged, not sent |
| 18 | Checklist items at go-live | Every seeded item active except the two suggestions; management trims before switching on |
| 19 | Statutory filing and payroll-input due days | Statutory by the 15th, payroll inputs by the 25th (nearest earlier working day) |
| 20 | Default optional stages per band | A: assessment, reference verification, salary negotiation. B: reference verification. C, D: none. LAUNCH: resume screening, HR screening, assessment, reference verification |
| 21 | Address hard-match (`Employee` has no address) | Phone and email only |
| 22 | Job openings without a requisition | Fair-hiring rules apply; raise a requisition to start the clock and to make an offer |
| 23 | Hold pauses deadlines | Paused |
| 24 | Offers with no band top | Counted as above band; management approves |
| 25 | Interview-slot clock end | Until scheduled |
| 26 | Department Head grants | Nobody yet; falls back to Management; a grant must name its department |
| 27 | Offers need a running requisition while `recruitment` is on | Refused otherwise |
| 28 | Offers accepted before the switch | Move them through the offer, or hire before switching on |
| 29 | Free-text ATS department | Fall back to Management; fix names to match |
| 30 | ATS offer list shows CTC to every `recruit:read` user | Left as is |
| 31 | KPI 1: requisitions or heads | One per requisition, met when its positions joined |
| 32 | KPI 9: uploaded KRA document counts | Yes |
| 33 | Scorecard for HR Executives | No; HR Head grant holders only |
| 34 | Manager's view of new-employee feedback | The three ratings; comment only for management and HR Head |
| 35 | First live (rated) month | None; every month is shadow until set |
| 36 | Inclusive half-point edges; a measured part carries a two-part KPI | Inclusive; yes |

Questions 37–40 (Phase 5 review) are in ROADMAP. Phase 6:

| # | Question | Built default |
|---|---|---|
| 41 | HR Head and the attention panel; other HR staff's scorecards | No to both |
| 42 | CSV or real .xlsx | CSV (UTF-8 with BOM) |
| 43 | Which recruitment costs, who records them | Agency, job board, referral bonus, assessment, advertising, other; Management and HR Head record |
| 44 | Default report schedules | Five on (daily ×2, weekly ×2, monthly HR management); six monthly off |
| 45 | Attention thresholds | As in D149 |
| 46 | Department heads receive the manpower report | No (they can open it) |
| 47 | Scheduled reports by email, and outside the company domain | In the app only; email per schedule, logged outside production |

## 11. Recommended improvements

1. **S-1.** Done (D190): the person concerned and their reporting line are excluded from grievance read and close, with a guard and an integration test.
2. **View and export logging (S-2).** Done (D129); Phase 6 views, drill-downs and CSV downloads use it (D171).
3. **Guards in the tick (S-6).** Call `ensureHrOpsGuards` at the start of `runHrOpsTick`.
4. **Department heads by department (S-7)** for requisitions.
5. **Filing proof.** Byte check and a gated viewer (S-4).
6. **Navigation.** Expose reviews, My part and feedback to people without `hr:read`. Add reviews-due and flags-to-explain counts to My Work.
7. **Lane logging.** Route the five-minute fast lane through `runCronLane` so it writes `CronRunLog`. Or confirm the `frequent` lane covers it (Q11).
8. **Drain per module.** Make the outbox drain respect module switches, so switching a module off also holds its queued messages.
9. **E2E tests.** Add HR-ops Playwright tests for the AC walk-throughs.
10. **Database role (Q15).** Consider a non-owner database role for the app.
