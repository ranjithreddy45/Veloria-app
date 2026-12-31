# HR-ops data model

Planned tables, by phase, and how they connect to what exists. All new tables are additive; no existing column is changed. Names are provisional until each phase is built; the schema in `prisma/schema.prisma` is the source of truth once it is.

Conventions: `legalEntityId` → `LegalEntity.id` (company); subjects → `Employee.id`; actors → `User.id`; times in UTC, shown in IST; every "event" table is append-only at DB level (DECISIONS D9).

## Existing tables HR-ops reads

| Table | Used for |
|---|---|
| `User` | Actors, login, notification channel addresses |
| `Employee` | Subjects; `reportingManagerId` for escalation; `dateOfJoining` for review milestones; `status`/`dateOfExit` for attrition |
| `LegalEntity`, `Department` | Company and department scope |
| `Holiday` | Holidays in the business calendar |
| `LeaveRequest` | Approved leave pauses reminders and EOD/checklist obligations |
| `AttendanceRecord`, `Regularization`, `MonthlyAttendanceSheet` | Checklist auto-completion |
| `Rec*` | Recruitment pipeline (extended in Phase 4) |
| `HrRequiredDocType`, `HrDocument` | KPI 8 documentation completeness |
| `HrKraDocument`, `KraScorecard` | KPI 9 KRA closure (`KraScorecard.employeeId` is a **User** id — map through `Employee.userId`) |
| `EmployeeJourney`, `JourneyTask`, `ExitInterview` | Induction (KPI 10), exits (KPI 11) |
| `HrPayrollRun` | Payroll checklist evidence (read only) |
| `Notification` | In-app channel |

## Phase 1: foundations and tasks

```mermaid
erDiagram
  User ||--o{ HrOpsRoleGrant : holds
  LegalEntity ||--o{ HrOpsRoleGrant : scopes
  LegalEntity ||--o{ HrWorkCalendar : has
  HrWorkCalendar ||--o{ HrWorkCalendarMember : covers
  Employee ||--o{ HrWorkCalendarMember : "works on"
  HrTaskCategory ||--o{ HrTask : classifies
  Employee ||--o{ HrTask : "assigned to"
  User ||--o{ HrTask : "assigned by"
  HrTask ||--o{ HrTaskEvent : "history (append-only)"
  HrTask ||--o{ HrTaskAttachment : evidence
  HrTask ||--o{ HrTaskExtension : "deadline requests"
  HrOpsAuditEvent }o--|| User : actor
```

| Table | Key fields |
|---|---|
| `HrOpsFlag` | key (unique), enabled (default false), updatedById, updatedAt |
| `HrOpsSetting` | key (unique), value Json, version, updatedById, updatedAt — every configurable threshold: EOD reminder/due time (18:30/19:00), daily message cap, retry limit and back-off, approval due time (24 h), inactivity days (3), bulk-update limit (10 in 5 min), repeated-extension limit (2), minimum sample size (5), management clocks. Changes audited |
| `HrRetentionPolicy` | recordType (unique), keepMonths? (null = keep everything), approvedById?, approvedAt? — nothing is auto-deleted until approved (spec 2.1, open item 5) |
| `HrOpsRoleGrant` | userId, role (CEO, MANAGEMENT, HR_HEAD, HR_EXECUTIVE, RECRUITER, DEPARTMENT_HEAD, AUDITOR, VERIFIER, POSH_COMMITTEE), legalEntityId?, departmentId?, location?, grantedById, createdAt, revokedAt? |
| `HrWorkCalendar` | legalEntityId, teamKey? (e.g. `HR`, `SALES`), name, workStart "10:00", workEnd "19:00", weeklyOffs Int[] (0 = Sunday) |
| `HrWorkCalendarMember` | calendarId, employeeId (unique per employee) |
| `HrTaskCategory` | key, name, autoVerify (bool, management-controlled), evidenceRequired default |
| `HrTask` | code (unique, e.g. `HR-000123`), title, description, categoryId, legalEntityId, departmentId?, location?, assignedById (User), assigneeEmployeeId, assignedAt, priority (CRITICAL/HIGH/MEDIUM/LOW), originalDueAt, currentDueAt, extensionCount, estimatedMinutes?, status, latestUpdate?, evidenceRequired, dependsOnText?, dependsOnEmployeeId?, dependsOnDepartmentId?, delayReason?, completedAt (server-set), verificationStatus, verifiedById?, managementComment?, cancelledReason? |
| `HrTaskEvent` | taskId, kind (CREATED, STATUS, UPDATE, EVIDENCE, EXTENSION_REQUESTED/DECIDED, REASSIGNED, COMMENT, CORRECTION), fromStatus?, toStatus?, field?, oldValue?, newValue?, note?, actorId?, source (UI/API/SYSTEM), createdAt (DB-set) |
| `HrTaskAttachment` | taskId, fileName, mimeType, sizeBytes, data (storage ref via `storeIncomingFile`), uploadedById |
| `HrTaskExclusion` | taskId, startedAt, endedAt?, reason, confirmedById (Management) — confirmed external-dependency periods excluded from the clock (spec 3.2, 8.3) |
| `HrTaskExtension` | taskId, requestedById, requestedDueAt, reason, status (PENDING/APPROVED/REJECTED), decidedById?, decidedAt?, dueAt (approval clock) |
| `HrOpsAuditEvent` | entityType, entityId, field?, oldValue?, newValue?, actorId?, source, reason?, approvedById?, createdAt (DB-set) — append-only; also records views/exports of confidential records |

Statuses (`HrTaskStatus`, the spec's 9): ASSIGNED, ACKNOWLEDGED, IN_PROGRESS, AWAITING_INFO, BLOCKED, SUBMITTED, COMPLETED, REOPENED, CANCELLED. **Overdue is computed** (open, not submitted, now > currentDueAt), never stored.

**Write protection (AC 7).** Event tables (`HrTaskEvent`, `HrOpsAuditEvent`, …) reject UPDATE and DELETE. On the mutable rows a second trigger rejects any change to a completion time once it is set — `HrTask.completedAt`, `HrChecklistInstance.completedAt`, `HrEodReport.submittedAt` — and rejects DELETE of those rows; it also sets them from `now()` when they are first written. (One exception, Phase 3: a verifier's rejection clears a checklist item's completion so it can be done again — see Phase 3 below.) A rejected attempt is logged (it feeds the spec 9 "attempt to backdate or alter closed records" flag).

## Phase 2: follow-up engine

Note: `HrReminderRule` already exists (date-based HR reminders — birthdays, anniversaries, document expiry — run by `cron/hr-reminders`); the HR-ops rules are task-lifecycle rules and get their own table (DECISIONS D22).

```mermaid
erDiagram
  HrTask ||--o{ HrDelayExplanation : explains
  HrDelayExplanation |o--o| HrTaskExtension : proposes
  HrOpsReminderRule ||--o{ HrOpsDelivery : produces
  User ||--o{ HrOpsDelivery : receives
  HrOpsDelivery |o--o| Notification : "in-app copy"
  User ||--o{ HrNotificationPref : sets
```

| Table | Key fields |
|---|---|
| `HrOpsReminderRule` | key, trigger (ASSIGNED, UNACKNOWLEDGED, BEFORE_DUE, DUE, OVERDUE…), offsetMinutes, workingTime (bool), action (REMIND, REQUIRE_EXPLANATION, ESCALATE_MANAGER, ESCALATE_MANAGEMENT, ESCALATE_CEO, DAILY_SUMMARY), active, version, updatedById |
| `HrOpsDelivery` | dedupeKey (unique: record + rule + occurrence + recipient + channel), userId, channel (IN_APP/EMAIL/WHATSAPP/PUSH), priority, title, link, status (QUEUED/SENT/DELIVERED/FAILED/SANDBOXED/HELD), attempts, nextAttemptAt, lastError, notificationId?, sentAt? |
| `HrNotificationPref` | userId, channel, enabled (escalations ignore it), dailyCap? |
| `HrDelayExplanation` | taskId, seven answers, managementRequired, proposedDueAt? (→ creates `HrTaskExtension`), submittedById, createdAt (DB-set) |

## Phase 3: checklists and end-of-day report

Built 21 Dec 2026 (branch `hr-ops/phase-3-checklists`). Down SQL: [migrations/phase-3.down.sql](migrations/phase-3.down.sql).

```mermaid
erDiagram
  HrChecklistTemplate ||--o{ HrChecklistTemplateItem : has
  HrChecklistTemplateItem ||--o{ HrChecklistInstance : generates
  Employee ||--o{ HrChecklistInstance : owns
  LegalEntity ||--o{ HrChecklistInstance : "for company"
  HrChecklistInstance ||--o{ HrChecklistAttachment : proof
  Employee ||--o{ HrMissedDayReason : explains
  HrTaskRecurrence ||--o{ HrTask : generates
  HrTaskRecurrence ||--o{ HrTaskRecurrenceRun : "one per period"
  HrTaskRecurrenceRun ||--|| HrTask : "the task"
  Employee ||--o{ HrTaskRecurrence : "assigned to"
  Employee ||--o{ HrEodReport : submits
  HrEodReport ||--o{ HrEodAppendix : corrections
```

KPI 13 (weekly hiring tracker by Monday 10:00, monthly HR report by the 5th) is evidenced by the `completedAt` of the corresponding checklist instances seeded in spec 5.2.

| Table | Key fields |
|---|---|
| `HrChecklistTemplate` | key? (unique; seed key, null for templates made in the UI), name, ownerRole (`HrOpsRole`), legalEntityId? (null = every company the owner covers), active, version, createdById?, updatedById? |
| `HrChecklistTemplateItem` | key? (unique, seed key), templateId, title, frequency, completionCriteria, verification, autoRuleKey? (AUTO only; `AUTO_RULES` in `src/lib/hr-ops/checklist.ts`), evidenceRule (NONE/NOTE/FILE), dueDay? (weekly 1 = Mon … 7 = Sun; monthly 1–28; null = last working day of the period), dueTime? ("HH:MM" IST; null = end of the owner's working day), sortOrder, active, version |
| `HrChecklistInstance` | itemId, itemVersion, title, frequency, verification, evidenceRule, completionCriteria and autoRuleKey? (all copied when generated, so a later template edit never changes an item already made), ownerEmployeeId, legalEntityId, periodKey (`2026-12-21`, `2026-W52`, `2026-12`); **unique (itemId, ownerEmployeeId, legalEntityId, periodKey)**; dueAt, periodEndsAt, status, completedAt (DB-set), completedById? (null = the system), autoDetail? (what the system saw), note?, verificationStatus (`HrVerificationStatus`), verifiedById?, verifiedAt (DB-set), verifierComment? |
| `HrChecklistAttachment` | instanceId, fileName, mimeType, sizeBytes, data (storage ref), uploadedById, createdAt (DB-set) |
| `HrMissedDayReason` | ownerEmployeeId, dayKey (**unique together**), reason, createdById, createdAt (DB-set) — one reason covers all of that day's missed daily items |
| `HrTaskRecurrence` | title, description?, categoryId, legalEntityId, assigneeEmployeeId, priority, frequency, dueDay?, dueTime?, evidenceRequired, active, version, createdById (the assigner of every generated task), updatedById? |
| `HrTaskRecurrenceRun` | recurrenceId, periodKey, taskId (unique); **unique (recurrenceId, periodKey)** — one task per recurrence per period, written in the task's own transaction |
| `HrTask` (Phase 1 table, one new column) | recurrenceId? → `HrTaskRecurrence` (plain index, no unique key) — null on every task not made by a recurrence |
| `HrEodReport` | employeeId, legalEntityId, dayKey (**unique together**), dueAt, generated Json (system-filled at submit, `EodSnapshot` in `src/lib/hr-ops/eod.ts`), explanation?, supportNeeded?, otherWork?, submittedById, submittedAt (DB-set) |
| `HrEodAppendix` | reportId, note, actorId, createdAt (DB-set) — corrections are appended |

Enums: `HrChecklistFrequency` DAILY/WEEKLY/MONTHLY · `HrChecklistVerification` AUTO (the data proves it; not tickable by hand) / EVIDENCE (the owner attaches a note or file) / VERIFIER (a verifier, never the owner, confirms) · `HrChecklistStatus` OPEN, DONE (on time), AUTO_DONE (on time, proven by data), LATE_DONE, MISSED.

Settings (`HrOpsSetting`): `eod.times` (remindAt 18:30, dueAt 19:00, summaryAt 19:30, escalateAfterWorkingMinutes 60), `eod.roles` (default HR_HEAD, HR_EXECUTIVE), `checklist.pendingLimitHours` (24). Switches (`HrOpsFlag`): `checklists`, `eod`.

**Write protection** (`db-guards.ts`, guards version 4; DECISIONS D41, D45):
- `HrChecklistInstance` — on insert the DB forces status OPEN and no completion; owner, company, period, deadline, item and the copied rules never change; dueAt within the period; completion time is the DB's clock and a completion after the deadline (or of a MISSED item) is stored as LATE_DONE; AUTO_DONE only for an AUTO item and only without a person; MISSED only from OPEN and only after the period ends; a completed item can't be edited; a completion is undone only by a verifier's REJECTED of one that was PENDING (and back to MISSED only once the period is over); a VERIFIED item is frozen; no delete.
- `HrEodReport` — insert only (submittedAt and createdAt set by the DB); any update or delete is refused: the report is locked.
- `HrMissedDayReason`, `HrEodAppendix` — append-only. `HrChecklistAttachment` — never changed or deleted.
- All five reject TRUNCATE.

## Phase 4: recruitment (extends `Rec*`)

Built 21 Dec 2026 (branch `hr-ops/phase-4-recruitment`). Down SQL: [migrations/phase-4.down.sql](migrations/phase-4.down.sql). The ATS tables keep working as before; Phase 4 adds new tables and four nullable columns, and no unique key on an existing table.

```mermaid
erDiagram
  RecJobOpening ||--o| RecRequisition : "position (1:1)"
  LegalEntity ||--o{ RecRequisition : company
  RecBandPolicy ||--o{ RecRequisition : "deadlines (copied at approval)"
  RecRequisition ||--o{ RecRequisitionEvent : "history (append-only)"
  RecRequisition ||--o{ RecManagementClock : clocks
  RecRequisition ||--o{ RecDelayFlag : delays
  RecApplication ||--o{ RecStageEvent : "history (append-only)"
  RecCandidate ||--o{ RecDeclaration : "declarations (append-only)"
  RecCandidate ||--o{ RecConflict : conflicts
  RecCandidate ||--o{ RecEvaluatorAssignment : "independent evaluator"
  RecInterview ||--o{ RecScorecard : "scores (blind, append-only)"
  RecOffer ||--o{ RecApproval : prerequisites
  RecApplication ||--o{ RecApproval : "skip a stage"
  RecBenchRole ||--o{ RecBenchEntry : bench
  RecBenchRole ||--o{ RecRequisition : "launch shortlist"
```

`RecCandidate`, `RecApplication`, `RecInterview` and `RecOffer` ids are plain strings in the new tables (the ATS uses relationless keys); only `RecRequisition → RecJobOpening`, `→ LegalEntity`, `→ RecBenchRole`, the requisition's events/clocks/flags and the bench entries have foreign keys (all `Restrict`).

| Table | Key fields |
|---|---|
| `RecBandPolicy` | key (**unique**, `band|urgency|complexity`, `*` = any), band, urgency?, complexity?, shortlistDays, offerDays, joinDays (calendar days), countFrom (APPROVAL / SIGNING), optionalStages String[], active, version, updatedById? — seeded from spec 6.2; the most specific active row wins |
| `RecRequisition` | jobOpeningId (**unique**), legalEntityId, band, urgency, complexity, ownerUserId, status, reason, ctcBandMax? (band top for offers), signingDate? (launch), benchRoleId?, raisedById, raisedAt (DB-set), decidedById?, approvedAt (DB-set), decisionNote?; copied at approval: policyKey, shortlistDays/offerDays/joinDays, clockStartAt, shortlistDueAt/offerDueAt/joinDueAt; milestones (set once, from the stage history): firstShortlistAt, offersAcceptedAt, joinedAt; position steps (DB-set once): jdFinalisedAt, publishedAt; heldAt (DB-set), holdReason, heldMinutes (DB-measured), closedAt (DB-set), closeReason |
| `RecRequisitionEvent` | requisitionId, kind (RAISED, APPROVED, DECLINED, JD_FINALISED, PUBLISHED, HELD, RESUMED, CANCELLED, OWNER, STATUS), fromStatus?, toStatus?, note?, actorId? (null = system), source, createdAt (DB-set) — append-only |
| `RecStageEvent` | candidateId, applicationId?, requisitionId?, kind (ADDED, STAGE, EXIT, INTERVIEW_HELD, OFFER, POOL_STAGE), fromStage?, toStage?, exitKind?, reason?, meaningful (spec 6.2), approvalId? (an approved skip), actorId? (null = system or careers page), source (UI, LEGACY, PUBLIC, SYSTEM), createdAt (DB-set) — append-only |
| `RecManagementClock` | requisitionId, kind (REQUISITION_DECISION, INTERVIEW_SLOT, FEEDBACK), subjectId (requisition, application or interview; **unique (kind, subjectId)**), ownerUserId? (null = management), startedAt (DB-set), dueAt (calendar hours from the DB start), metAt? (DB-set once), closedAt? (DB-set once — the requisition was filled, cancelled or declined with the clock open; distinct from met) — time past dueAt, to met/closed and without time on hold, is management's when the owner is management (D69, D70) |
| `RecDelayFlag` | requisitionId, kind (SHORTLIST_DUE, OFFER_DUE, JOIN_DUE, INACTIVE), occurrence (the deadline, or the last activity, as ISO), dueAt; **unique (requisitionId, kind, occurrence)**; raisedAt (DB-set), resolvedAt? (DB-set once), reason?, reasonById?, reasonAt (DB-set) — the owner's explanation, written once |
| `RecDeclaration` | candidateId, context (CANDIDATE = the candidate's own, recorded by HR; EVALUATION; OFFER), declarerUserId, relationship (NONE, FAMILY, PERSONAL), relatedEmployeeId?, detail?, createdAt (DB-set) — append-only |
| `RecConflict` | candidateId, dedupeKey (**unique**), userId? (the blocked login), employeeId?, source (DECLARED, REFERRAL, HARD_MATCH), detail, status (OPEN, CONFIRMED, DISMISSED), reviewedById?, reviewedAt (DB-set), reviewNote? |
| `RecEvaluatorAssignment` | candidateId, userId, reason, assignedById, createdAt (DB-set), revokedAt? (DB-set once) |
| `RecScorecard` | interviewId, candidateId, applicationId?, interviewerUserId; **unique (interviewId, interviewerUserId)**; ratings Json (criterion → 1–5), overall 1–5, recommendation, notes?, createdAt (DB-set) — append-only |
| `RecApproval` | subjectKey (**unique**; kind + subject + attempt), kind (SKIP_STAGE, OFFER_DEPT_HEAD, OFFER_BUDGET, OFFER_ABOVE_BAND, OFFER_LETTER), candidateId, applicationId?, offerId?, requisitionId?, detail Json?, reason, status (PENDING, APPROVED, REJECTED), requestedById, requestedAt (DB-set), dueAt, decidedById?, decidedAt (DB-set), decisionNote? |
| `RecBenchRole` | key (**unique**), name, legalEntityId? (null = every company), target (default 3), active, createdById? |
| `RecBenchEntry` | roleId, candidateId, prescreenedById, prescreenedAt (DB-set), note?, active, removedAt (DB-set), removedById?, removedReason? |
| `RecCandidate` (ATS, two new columns) | referralName? (mandatory when the source is a referral), referredByEmployeeId? (a referral by an employee conflicts that employee) |
| `RecApplication` (ATS, one new column) | hrStage? — the spec 6.1 stage (`SPEC_STAGES` / `EXIT_STAGES` in `src/lib/hr-ops/recruitment.ts`); null on applications made while the switch was off (read from the ATS stage) |
| `RecOffer` (ATS, one new column) | selectionReason? — the documented selection reason, required before release |

Enums: `RecBand` A/B/C/D/LAUNCH · `RecUrgency` NORMAL/URGENT · `RecComplexity` STANDARD/COMPLEX · `RecRequisitionStatus` RAISED, APPROVED, JD_FINALISED, PUBLISHED, SOURCING, ON_HOLD, FILLED, CANCELLED · `RecClockKind` · `RecConflictSource` · `RecConflictStatus` · `RecApprovalKind` · `RecApprovalStatus` · `RecDelayKind` · `RecDeclarationContext` · `RecRelationship`.

Settings (`HrOpsSetting`): `recruitment.inactivityDays` (3 working days), `recruitment.clockHours` (REQUISITION_DECISION 24, INTERVIEW_SLOT 48, FEEDBACK 24). Switch (`HrOpsFlag`): `recruitment`. The end-of-day snapshot (`EodSnapshot.recruitment`) gains an optional `candidatesContacted`.

**Write protection** (`db-guards.ts`, guards version 5; DECISIONS D48–D64):
- `RecStageEvent`, `RecRequisitionEvent`, `RecDeclaration`, `RecScorecard` — append-only (createdAt set by the DB).
- `RecRequisition` — never deleted; insert forced to RAISED with no approval, deadlines or milestones; status moves only along the lifecycle (raised → approved/cancelled; running → later step, hold, filled, cancelled; hold → running or cancelled; D72); at approval the clock starts at the DB's time or the signing date and the deadlines follow it in order within 400 days; company, position and raiser never change; approved once, from RAISED, by someone other than the raiser, with its deadlines (approval time from the DB); band, policy and deadlines frozen after approval, moving only by the time on hold, which the DB measures (`heldAt` → `heldMinutes`); milestones and position steps set once; FILLED only with `joinedAt`, CANCELLED only with a reason; a filled or cancelled requisition is frozen.
- `RecApplication` (ATS) — `hrStage` changes only together with a `RecStageEvent` to that stage written in the same transaction; inserted only without it; never cleared. Nothing else on the row is touched, so the ATS behaves as before.
- `RecManagementClock` — started at the DB's time with the length the app asked for (1–720 h); start and due never change; met once or closed once (DB time), never both. `RecDelayFlag` — what it found never changes; resolved once; reason written once with its author (DB time).
- `RecConflict` — DECLARED and REFERRAL stored CONFIRMED, HARD_MATCH stored OPEN; only an OPEN one is reviewed, once, by someone other than the matched person (DB time); otherwise frozen.
- `RecApproval` — inserted PENDING (DB time); the request never edited; decided once, never by the requester (DB time).
- `RecEvaluatorAssignment` — only revoked, once. `RecBenchEntry` — only removed, once, with who and why.
- No delete on any of them; all eleven new tables reject TRUNCATE.

## Phase 5: quality of hire, scoring, integrity

Built 21 Dec 2026 (branch `hr-ops/phase-5-scoring`). Down SQL: [migrations/phase-5.down.sql](migrations/phase-5.down.sql). Fourteen new tables and three enums; no column or unique key added to an existing table. Employee, company, candidate, requisition and payroll-run ids are plain strings (no foreign keys into existing tables); only the scorecard and review children have foreign keys to their parents (`Restrict`).

```mermaid
erDiagram
  HrScorecardVersion ||--o{ HrScorecardSnapshot : "scored with"
  HrScorecardSnapshot ||--o{ HrScoreDispute : "disputes and explanations"
  HrHireReview ||--o{ HrHireReviewAppendix : "corrections (append-only)"
  Employee ||..o{ HrHireReview : "milestones 7..180"
  Employee ||..o| HrHireLink : "hired from"
  Employee ||..o{ HrNewHireFeedback : gives
  Employee ||..o| HrEmployeeProbation : probation
  EmployeeJourney ||..o| HrExitDetail : "exit type"
  LegalEntity ||..o{ HrStatutoryFiling : files
  LegalEntity ||..o{ HrStatutoryNotice : receives
  PayrollRun ||..o{ HrPayrollCorrection : "corrected after"
  LegalEntity ||..o{ HrGrievance : records
```

| Table | Key fields |
|---|---|
| `HrScorecardVersion` | version (**unique**), definition Json (13 KPIs: points, targets, half limits, parts, samples, rating bands, minimum measurable points), effectiveFrom (`YYYY-MM`), note, createdById — append-only; v1 = the spec defaults, created on first use by `SYSTEM` |
| `HrScorecardSnapshot` | versionId, subjectEmployeeId, subjectUserId?, legalEntityId (the first company covered), periodKey, revision, supersedesId?, revisionReason?, asOf, inputs Json (the facts with record ids, confirmed flags and upheld disputes applied, companies, shadow), result Json (the full `ScorecardResult`), breakdown Json (per company), indicators Json (discipline indicators, no points), status, score?, rating?, shadow, measuredPoints, earnedPoints, createdById? (null = the monthly job); **unique (subjectEmployeeId, periodKey, revision)** — append-only |
| `HrScoreDispute` | snapshotId, kind (DISPUTE / EXPLANATION), kpiKey, recordType?, recordId?, reason, status (OPEN, UPHELD, REJECTED; NOTED for explanations), raisedById, raisedAt, decidedById?, decidedAt (DB-set), decisionNote?, resultSnapshotId? (the revision an upheld dispute made) |
| `HrIntegrityFlag` | dedupeKey (**unique**), kind, severity (HIGH / LOW), subjectUserId?, subjectEmployeeId?, legalEntityId?, title, detail, evidence Json, recordIds String[], status (OPEN, EXPLAINED, CORRECTED, CONFIRMED), raisedAt, subjectNote? + subjectNoteAt (the person's one explanation), reviewedById?, reviewedAt (DB-set), outcomeNote? |
| `HrHireReview` | employeeId, legalEntityId, milestoneDay (7/15/30/60/90/180), dueAt, ownerEmployeeId? (reporting manager; null = management), form (SHORT / FULL), answers Json?, system Json? (attendance and retention, filled by the server), overall?, probationOutcome?, submittedById?, submittedAt (DB-set); **unique (employeeId, milestoneDay)** |
| `HrHireReviewAppendix` | reviewId, note, actorId, createdAt — corrections to a submitted review; append-only |
| `HrNewHireFeedback` | employeeId, legalEntityId, milestoneDay (30 / 90), onboardingQuality, managementSupport, roleClarity (1–5), comment?, createdById; **unique (employeeId, milestoneDay)** — append-only |
| `HrHireLink` | employeeId (**unique**), candidateId, applicationId?, requisitionId?, offerId?, recruiterUserId?, source?, role?, createdById? — append-only |
| `HrEmployeeProbation` | employeeId (**unique**), legalEntityId, probationEndDate, outcome? (CONFIRMED / EXTENDED / NOT_CONFIRMED), note?, decidedById?, decidedAt (DB-set), createdById |
| `HrExitDetail` | journeyId (**unique**), employeeId, legalEntityId, exitType (VOLUNTARY / INVOLUNTARY), recordedById, correctedById?, correctedAt (DB-set), correctionNote?, needsConfirmation (default false), confirmedById?, confirmedAt? (DB-set; D121) |
| `HrStatutoryFiling` | legalEntityId, kind (PF, ESI, PT, LWF, SE), periodKey, dueDate, filedAt (DB-set), filedById?, proofName?, proofMime?, proofData? (evidence data-URL, type checked — D132), note?, createdById, needsConfirmation (default false), confirmedById?, confirmedAt? (DB-set; D121); **unique (legalEntityId, kind, periodKey)** |
| `HrStatutoryNotice` | legalEntityId, filingId?, kind (NOTICE / PENALTY), receivedAt, detail, recordedById — append-only |
| `HrPayrollCorrection` | legalEntityId, payrollRunId, employeeId?, reason, recordedById — no amounts; append-only |
| `HrGrievance` | legalEntityId, type (GENERAL, DISCIPLINE, POSH), raisedByEmployeeId?, aboutEmployeeId?, summary, raisedAt (DB-set), dueAt (7 working days), closedAt?, closedById?, outcomeNote?, needsConfirmation (default false), confirmedById?, confirmedAt? (DB-set; D121) — disciplinary actions (KPI 12) are DISCIPLINE rows; POSH rows are visible to Internal Committee grant holders only and never read by the scorecard |

Enums: `HrScoreDisputeStatus` · `HrIntegrityFlagStatus` · `HrGrievanceType`.

Settings (`HrOpsSetting`): `scorecard.firstLivePeriod` (null = every month is shadow), `scorecard.snapshotDay` (3), `scorecard.indicators`, `integrity.thresholds`, `qoh.minSample` (3), `qoh.feedbackMilestones` ([30, 90]), `reviews.startedAt` (set once, when reviews are first scheduled), `integrity.dailyScannedDay` (the daily scan's marker). Switches (`HrOpsFlag`): `hire_reviews`, `scorecard`, `integrity`.

Expected records with no row of their own carry the id `<rowId>@<what>` (for example an employee's KRA due, `…@kra:2026-12`), typed as the row they hang on (DECISIONS D110).

**Write protection** (`db-guards.ts`, guards version 7 after the review fixes; DECISIONS D99–D112, D121, D125):
- `HrScorecardVersion`, `HrScorecardSnapshot`, `HrHireReviewAppendix`, `HrNewHireFeedback`, `HrHireLink`, `HrStatutoryNotice`, `HrPayrollCorrection` — append-only.
- `HrScoreDispute` — inserted OPEN (NOTED for an explanation); what was raised never changes; decided once, OPEN → UPHELD or REJECTED, with a note, by someone who is neither the raiser nor the person scored (DB time); `resultSnapshotId` set once, only when upheld.
- `HrIntegrityFlag` — inserted OPEN with no note or review; what was found never changes; the person's note written once; reviewed once, from OPEN, by someone other than the person concerned, with an outcome note (DB time).
- `HrHireReview` — inserted unanswered; employee, milestone, due date and form fixed; submitted once, with answers and the submitter (DB time); then locked — corrections go to the appendix.
- `HrEmployeeProbation` — the end date may move until the decision; decided once, with the decider (DB time); never by the employee or anyone below them in the reporting chain (D125).
- `HrExitDetail`, `HrStatutoryFiling`, `HrGrievance` — `needsConfirmation` fixed at insert; confirmed once, only when needed, by someone other than the recorder (DB time; D121).
- `HrExitDetail` — the type corrected at most once, with who and a note.
- `HrStatutoryFiling` — inserted without proof; filed once, only with proof and the filer (DB time); then locked.
- `HrGrievance` — raised at the DB's time; what was raised never changes; closed once, with who and an outcome.
- No delete on any of them; all fourteen tables reject TRUNCATE.

## Phase 6: dashboards and reports

Built 21 Dec 2026 (DECISIONS D136–D172). Four new tables; no change to an existing table and no `@unique` on one. Every number comes from one metric registry (`src/lib/hr-ops/dashboards.ts`, pure) over facts loaded by `src/lib/hr-ops/server/dashboard-data.ts`; each number carries the ids of the records it counted, so it opens exactly those records (spec 10.5, AC 17). Reports (`src/lib/hr-ops/reports.ts`) are built from the same figures and checked by `reconcileReport` (AC 13).

| Table | Key fields | Write protection |
|---|---|---|
| `HrReportSchedule` | reportKey, legalEntityId? (null = every company), frequency DAILY/WEEKLY/MONTHLY, weekday?, monthDay? (1–28), time "HH:MM" IST, workingDaysOnly, recipientRoles[], recipientUserIds[], channels[] (IN_APP, EMAIL; default IN_APP), active (default off), createdById, updatedById | Management only (server, `checkSchedule`, audited). DB: never deleted ("switch one off instead"); reportKey, createdById and createdAt never change; createdAt set by the DB. Seeded once per report (D155) |
| `HrReportRun` | scheduleId? (null = saved by hand), reportKey, legalEntityId?, rangeKind, rangeKey, runFor, status OK/FAILED, recipientUserIds[], digest Json (`{asOf, figures}`: each figure's value and sorted `type:id` ids, D158), reconcileErrors Json, error?, createdById?; **unique (scheduleId, rangeKind, rangeKey)** | Append-only (UPDATE and DELETE refused). The unique key makes two ticks store one run |
| `HrRecruitmentCost` | legalEntityId, requisitionId?, kind (AGENCY, JOB_BOARD, REFERRAL_BONUS, ASSESSMENT, ADVERTISING, OTHER), amount Decimal(12,2), incurredOn Date, note, reversesId? **@unique** (new table), recordedById | Append-only. Amount above zero unless a reversal; a reversal is the opposite amount of an original in the same company, once (D170). Never salaries or offer figures |
| `HrSavedView` | userId, page (home, recruitment, attention), name, query (cleaned with `cleanSavedQuery`) | Owner only, by the server; not guarded (the owner removes their own) |

All three guarded tables reject TRUNCATE. `GUARDS_VERSION` is 8. Down SQL: `migrations/phase-6.down.sql`.

Switches (`HrOpsFlag`, off by default): `dashboards` (the HR dashboard at `/hr-ops`, recruitment dashboard, attention panel, individual views, drill-down) and `reports` (reports, CSV, schedules, recruitment costs, and the scheduled runs in the five-minute job). Report deliveries belong to the `reports` module in the outbox (`deliveryModule("HrReportRun")`).

Settings (`HrOpsSetting`, management, audited): `dashboards.settings` (`DASHBOARD_DEFAULTS`: fresh 3 working days, stuck after 7 days, repeated extensions 2) and `attention.settings` (`ATTENTION_DEFAULTS`, D149). An invalid stored value falls back to the defaults.

Reads only (no new column): tasks and their events, extensions, exclusions and delay explanations; checklist instances; end-of-day reports and missed-day reasons; requisitions, stage events, interviews, applications, delay flags, approvals, conflicts; grievances (codes only, POSH only for the committee); regularizations; joiners and exits; integrity flags; scorecard snapshots; hire links and reviews (`server/hire-outcomes.ts`, shared with Phase 5's quality-of-hire page).
