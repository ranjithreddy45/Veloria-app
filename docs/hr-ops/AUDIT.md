# HR-ops Phase 0 audit

Date: 21 December 2026 · Code audited: `main` at `0d9a2b04` · Spec: [SPEC.md](SPEC.md) (version of 21 December 2026)

Five read-only audits ran in parallel (data model, permissions, HR modules, notifications and jobs, frontend and tests), and their findings were checked and merged here. Verdicts: **REUSE** (fit as is), **IMPROVE** (exists, needs work), **BUILD** (missing). Paths are relative to the repo root; `schema` means `prisma/schema.prisma`.

The headline: the CRM already has a large People/HR module — employee master, attendance, leave, payroll and statutory exports, onboarding/offboarding journeys, a recruitment ATS and KRA scorecards. What it lacks is everything that makes HR *accountable*: an HR task system with verification, a follow-up and escalation engine, recurring checklists, the end-of-day report, the 13-KPI scorecard, and the controls (append-only audit, sandboxed outbound messages, multi-role access, per-team calendars) the spec builds on.

---

## 1. Identity and organisation

| Item | Where | Verdict |
|---|---|---|
| Login identity | `User` (schema ~L345): one `role` enum value, `isActive` | REUSE for actors |
| HR master record | `Employee` (~L6028): `empCode`, `legalEntityId` FK, department, designation, grade, `reportingManagerId` (self-relation), status, `dateOfJoining`, `dateOfExit`, `userId @unique` (optional) | REUSE: the subject of every HR-ops record |
| **Duplicate person tables** | `FinEmployee` (~L7460, Finance payroll, no link to User or Employee, holds `ctcMonthly`); `StaffProfile` (~L2458, legacy, `userId` only, holds `monthlyRate`) | **Report to owner, do not touch** (spec 0.3 stop point). One person can exist in User, Employee, StaffProfile and FinEmployee, with salary held in three places. Checked at table level only: counting duplicate *rows* needs a read of the production database, which needs the owner's approval |
| Companies | `LegalEntity` (~L5902) with seeds DIGIMARK, BILLION, NESTIVE, OLIVE, CSR, NEXTURA (`src/lib/hr/constants.ts`) | REUSE. **But** `Hr*` config, `Rec*`, `Fin*` and payroll tables key companies by a `entityId` string defaulting to `"BILLION"`, and ~8 HR actions hard-code it. New tables use the `LegalEntity.id` FK |
| Departments | `Department` (~L6006): name only — no company, no head, no parent | IMPROVE: department head needed for routing |
| Teams | No Team model. `User.salesTeam` (WEDDING/CORPORATE/SOCIAL) covers sales only | BUILD (a team key on the calendar is enough for spec 1.1/2.2) |
| Locations | `AttendanceSite` (geofence), `Venue`, free-text `Employee.workLocation` and `Holiday.location` | IMPROVE: no single location master; scope by free text for now |
| Reporting manager | `Employee.reportingManagerId` — already drives leave approval and reimbursement routing | REUSE (it is optional: routing must handle a missing manager) |
| Roles | `UserRole` enum, one per user (SUPER_ADMIN … HR_MANAGER, HR_EXECUTIVE, AUDITOR …). No Managing Director, Management, Recruiter or Department Head role; no secondary roles | BUILD a server-side grant table (spec 2.1: several roles per person, scoped) |

## 2. Permissions and data protection

- **Six overlapping permission mechanisms**: `ROLE_PERMISSIONS` + `hasPermission` (`src/lib/permissions.ts`); DB overrides per role (`RolePermission`, `src/lib/rbac.ts`); override-aware `sessionAllows` (`src/lib/permission-claims.ts`); BD `acqCan`; `INTERNAL_ROLES`; hard-coded role lists inside actions. — IMPROVE
- **Server-side checks exist** in every `hr-*` / `recruit-*` action file and HR API route. But ~250 action files use the static `hasPermission`, so **a permission revoked in Settings → Roles still works in server actions** (middleware honours the override, actions do not).
- **`/people` is not in middleware's `INTERNAL_ROUTES`**, so its `hr:read` route rule never runs; each of ~105 HR pages guards itself (the sampled ones do).
- **Session**: JWT with one role and a permission *delta* (full lists overflowed Apache's 8 KB header limit → 431). New grants/scopes must be looked up server-side, not put in the cookie.
- **Scoping**: HR data is company-wide by design (`hr:read` sees every entity). Reusable scope pattern: venue scope for the CRM venue role (`src/lib/crm-venue/scope.ts`).
- **Confidential data**: salaries/payroll `hr:payroll`; PAN/Aadhaar/bank `hr:statutory` (reveals and statutory exports are logged — the only logged views); payslips `hr:payroll` or self; candidates `recruit:*`; goals/reviews `hr:read` or direct manager; employee documents `hr:read` or self. Employee-report CSV exports are built in the browser and not logged.
- **Grievances**: none exist. `HelpdeskTicket` is visible to every `hr:write` holder, so it must not be reused for grievances or POSH.

**Security gaps found (pre-existing, outside this build's scope unless noted):**

1. **Unauthenticated email sender** — `src/app/api/health/email/route.ts` sends a test email to any `?test=` address with no sign-in check, and returns part of the SMTP username and raw SMTP errors. *Verified.* Recommend an immediate separate fix.
2. Permission overrides ignored by server actions (above).
3. `/people` route rule never enforced by middleware (above).
4. `AUDITOR` holds `hr:read`, so it reads every employee's documents, goals and reviews and the full employee master.
5. `FINANCE` holds the admin set including `users:manage-roles` (an owner decision on record; it can promote any account to SUPER_ADMIN).
6. `/api/files/[...key]` serves any stored file (including claim bills) to any staff member who has the key.
7. `ActivityLog` is not append-only: app code deletes rows (`src/actions/demo-engagement.actions.ts`) and seeding writes backdated `createdAt`.

## 3. Tasks, approvals and audit

| Item | Where | Verdict |
|---|---|---|
| CRM tasks | `Task` (~L1280): TODO/IN_PROGRESS/IN_REVIEW/DONE, used by `/tasks`, `/my-work` and 15+ CRM action files (follow-ups, cadences) | **Do not extend**: its status enum is shared with sales; no verifier, original/current due, extensions, evidence, company, delay reason; hard delete possible |
| Event execution tasks | `ExecutionTask` (~L3478): BLOCKED/DELAYED statuses, proof, `delayReason`, `EscalationRule` | Do not extend: bound to event plans, and stores "delayed" as a status (spec forbids) |
| Journey tasks | `JourneyTask` (onboarding/exit) | REUSE as evidence source (induction) |
| Generic approvals | `src/lib/approval-engine.ts` + `ApprovalRule/ChainStep/Request/Decision` (quotes, deals, bookings only; no due time, no escalation, no self-approval block) | IMPROVE later; Phase 2 approval centre is a read model over HR-ops items plus existing queues |
| Audit | `ActivityLog` (~L1496): not append-only, no source field, no reason, client-writable `createdAt`. Other trails: `LeadHistory` (has `via`), `HrClaimEvent`, `AcqStageTransition` … No table is append-only at DB level and there are no REVOKEs. The one trigger precedent: `installLedgerGuard()` in `src/actions/finance.actions.ts` creates the `fin_balance_check` constraint trigger at runtime | BUILD an HR-ops audit table protected by a DB trigger |

## 4. HR functionality against the spec

| Area | Exists | Verdict |
|---|---|---|
| Employee master, documents | `Employee` + statutory, education, history; `HrDocument`, `HrRequiredDocType` with missing-document counts (activation gate appears unenforced — unverified) | REUSE; documentation KPI (8) computable |
| Probation / confirmation | Nothing: no probation-end date; `PROBATION_END` reminder trigger is inert | BUILD minimum (date on employee) |
| Attendance | `AttendanceRecord` (GPS, selfie, flags), regularization, muster, monthly sheet, shifts; late arrivals measured against one org-wide start time | REUSE as checklist evidence |
| Leave | `LeaveType/Balance/Request`, comp-off, approvals | REUSE (approved leave pauses reminders) |
| Weekly offs / holidays | `Holiday` per entity + free-text location. **Weekly offs hard-coded Sat/Sun** in `src/lib/hr/leave-calc.ts` and the attendance sheet; `HrAttendancePolicy.weeklyOffs` stored but never read | BUILD the business calendar (spec 2.2) **beside** these; changing `leave-calc.ts` would change leave counts and payroll LOP |
| Recruitment ATS | `RecJobOpening`, `RecCandidate`, `RecApplication`, `RecInterview` (one rating), `RecOffer`, `RecBgvCheck`; public careers page; hire → `Employee` matched by email | IMPROVE: no requisition approval, band, deadlines, stage history, exit reasons, referral/relationship declaration, conflict enforcement, blind scorecards, offer approvals, bench |
| Onboarding | `OnboardingTemplate`, `EmployeeJourney`, `JourneyTask` (induction seeded) | REUSE |
| Post-joining reviews (7–180 days) | Nothing | BUILD |
| KRA scorecards | `KraScorecard` + hard-coded templates for 3 sales roles; gate → band → **payout %** | Do not reuse the engine: pay coupling is forbidden by spec 8.4. Reuse the snapshot pattern |
| Monthly KRA collection | `HrKraDocument` (uploaded file per employee per month) | REUSE as KPI 9 evidence |
| Grievances, POSH, discipline | Nothing | BUILD minimum (restricted) |
| Exit | Offboarding journeys (free-text reason, no voluntary flag), `ExitInterview`, `HrFnfSettlement` | REUSE; add voluntary/involuntary |
| Payroll | `HrPayrollRun` engine (+ PF/ESI/PT/TDS exports); also `FinPayrollRun` and `PayrollEntry` | Do not touch (spec: no payroll engine). Statutory filings and payroll corrections need minimum records |
| Checklists, EOD report | Template→instance precedents (`SOPTemplate`→`ExecutionPlan`, onboarding); `HrReminderRule` cron; nothing recurring by period; no daily HR report | BUILD |
| HR dashboards | `people/analytics`, recruitment overview, ~25 reports | IMPROVE: no management, recruitment-SLA or CEO-attention view |

**KPI source data today** (spec 8.1):

| # | KPI | Source exists? |
|---|---|---|
| 1 | Positions closed within SLA | Partial — `targetDate`, `filledAt`; no band, approval time, or candidate→employee FK |
| 2 | Quality of hire | No — no day-90 review |
| 3 | Shortlist speed, interviews per offer | Partial — (b) from interviews/offers; (a) needs shortlist timestamps |
| 4 | Offer conversion | Partial — (a) from `RecOffer`; (b) needs offer→employee link |
| 5 | Bench, venue-launch RMs | No |
| 6 | Statutory compliance | Config and export builders only — no filing/proof record |
| 7 | Payroll input accuracy | Proxies only (`lockedAt`, attendance sheet FINAL, `HrArrear`) |
| 8 | Documentation within 7 days | Yes (required doc types vs joining date) |
| 9 | KRA closure by the 5th | Partial — `KraScorecard.submittedAt` (3 sales roles), `HrKraDocument.createdAt` |
| 10 | Induction, day 30/60/90 reviews | Partial — induction via journey task; no reviews |
| 11 | Attrition, exit interviews | Partial — exits, `ExitInterview`; no voluntary flag |
| 12 | Grievance and discipline closure | No |
| 13 | Reporting discipline | No |

## 5. Notifications, jobs and time

| Item | Where | Verdict |
|---|---|---|
| In-app | `Notification` (type, title, message, `isRead`, `actionUrl`), `notify()` / `notifyAwait()` (`src/lib/notify.ts`, also mirrors web push), `/notifications` page, bell | REUSE as the in-app channel |
| Preferences | `User.notificationPreferences` JSON, email/SMS toggles only | IMPROVE (channel prefs, escalations locked on) |
| Email | `sendEmail` (`src/lib/email.ts`): SMTP then Resend; never throws; no delivery status | REUSE as channel adapter |
| Outbox precedent | `LeadAlertDelivery` + `src/lib/crm/new-lead-alert.ts`: claim, back-off, give-up alert | REUSE the pattern; BUILD a generic HR-ops delivery table with the spec's unique key |
| WhatsApp | `sendWhatsApp()` choke-point, provider from DB config (AiSensy live; Weflux kept as rollback per spec 1.1 — the switch exists in code, the rollback itself was not exercised); staff messages are not stored (`WhatsAppMessage` requires a customer `Contact`) | REUSE; HR templates need owner submission; owner decision 3 keeps WhatsApp off for now |
| Push | Web push (VAPID) mirrored by `notify`; native tokens stored but **no FCM/APNs sender** | REUSE web push |
| **Sandbox** | **None.** Nothing stops a dev machine with copied config from sending real messages. Tests avoid sends only by mocking | BUILD (spec 0.3) |
| Idempotency | Claim-first guarded updates, unique ledgers, outbox claims, `CronLaneLease` markers (no prune) | REUSE the patterns, not `CronLaneLease` as a marker store |
| Jobs | `/api/cron/{daily,frequent}` lanes (`JOBS` arrays, `runCronLane`, `CronRunLog`, failure alerts); `fast` lane every 5 min **driven by GitHub Actions**; production schedule sources disagree (needs a server check) | REUSE; HR-ops engine joins the fast lane under a lease |
| Time | UTC storage, IST display, `TZ=UTC`; IST helpers duplicated in ~6 files; **three conflicting working-day definitions** (sales 7 days 10:30–19:30, follow-ups Mon–Fri, leave Mon–Fri) | BUILD the shared business-calendar service |
| Quiet hours, caps, digests | Hand-rolled per sender; no caps | BUILD |
| Escalation ladders | Several (SLA war room, execution escalations, follow-up missed, readiness watchdog); none resolves all levels, removes duplicates and sends once at the highest level | BUILD |

## 6. Frontend and testing

- **Design system** (REUSE): `PageHeader` (actions slot), `StatTile` (no href — wrap in `Link` for drill-down), `StatusPill`, `Card`/`surface-glass`, `DataTable` (TanStack, mobile cards), `FacetFilterRail`, `BulkActionBar`, `SavedViewSelector` (`SavedView`), `ViewTabs`, `KanbanBoard` (no drag) and a dnd-kit board in `tasks/_components`, `MyCalendar` agenda and month grids, `AttentionFeed` (model for spec 10.3), `EmptyState`, skeletons, react-hook-form + zod, `FileUpload` + `storeIncomingFile`, `csv-export.ts`, print layout.
- **Module registry** `src/config/modules.ts` + `src/config/navigation.ts`; invariants pinned by `modules.test.ts`.
- **No route `loading.tsx`** allowed (pinned test, Next 16.1.6 prefetch bug): loading states go inside pages.
- **No Excel or PDF library**; no Gantt timeline.
- **Feature flags**: compile-time constants (`src/config/feature-flags.ts`) and env flags (`src/config/features.ts`, HR ones default **on**). No runtime store.
- **Mobile**: PWA + Capacitor shell; web push opens the notification URL; native push taps likely do not deep-link (unverified).
- **Tests**: Vitest (`src/**/*.test.ts`, node), 19 integration files need Postgres — **13 of them do not check for a `_test` database**, and plain `pnpm test` includes them. Playwright e2e (admin + 4 role users seeded; no HR or management users). CI: `tests.yml` (unit + integration on `veloria_test`), `e2e.yml`.
- **Docs**: no `CLAUDE.md` existed; created by this phase.

## 7. Test baseline (spec AC 18)

Run on 21 December 2026 against `main` @ `0d9a2b04`, after `pnpm install --frozen-lockfile` and `prisma generate`:

```
pnpm exec vitest run --exclude "**/*.integration.test.ts" --exclude "tests/e2e/**" --exclude "**/node_modules/**"
Test Files  2 failed | 354 passed (356)
Tests       2 failed | 4311 passed (4313)
```

Pre-existing failures (not caused by HR-ops):

1. `src/lib/crm/stranded-leads.test.ts` › reassignStrandedLeads › moves every open lead to one person … — assertion on the update payload.
2. `src/app/api/cron/fast/route.test.ts` › fast cron lane › releases lapsed holds alongside the other jobs — returns 500.

Integration (19 files) and e2e need Postgres, which this machine does not have, so their baseline is CI:

- **`tests.yml` on `main` @ `0d9a2b04`** — run [50802182112](https://github.com/ranjithreddy45/Veloria-app/actions/runs/50802182112): `unit` 2 failed / 4311 passed (the same two as above); `integration` 4 files failed / 15 passed, tests 1 failed / 181 passed. Failing: `acq-pipeline.integration.test.ts` (duplicate-mobile test + suite error), and suite-level errors in `invoice-cancel`, `portal-guest`, `sales-quotation` integration files.
- **`e2e.yml`** runs on pull requests only; the closest run is on the merged branch `feat/daily-sales-report` @ `97a01652` (PR #113, merged as `0d9a2b04`) — run [50802163705](https://github.com/ranjithreddy45/Veloria-app/actions/runs/50802163705): 161 passed, 4 failed, including `bd-leads.spec.ts`, `quotation.spec.ts` and `sales-leads.spec.ts`.

A later phase must not add failures to any of these lists (AC 18).
