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

**Write protection (AC 7).** Event tables (`HrTaskEvent`, `HrOpsAuditEvent`, …) reject UPDATE and DELETE. On the mutable rows a second trigger rejects any change to a completion time once it is set — `HrTask.completedAt`, `HrChecklistInstance.completedAt`, `HrEodReport.submittedAt` — and rejects DELETE of those rows; it also sets them from `now()` when they are first written. A rejected attempt is logged (it feeds the spec 9 "attempt to backdate or alter closed records" flag).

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

```mermaid
erDiagram
  HrChecklistTemplate ||--o{ HrChecklistTemplateItem : has
  HrChecklistTemplateItem ||--o{ HrChecklistInstance : generates
  Employee ||--o{ HrChecklistInstance : owns
  Employee ||--o{ HrMissedDayReason : explains
  Employee ||--o{ HrEodReport : submits
  HrEodReport ||--o{ HrEodAppendix : corrections
```

KPI 13 (weekly hiring tracker by Monday 10:00, monthly HR report by the 5th) is evidenced by the `completedAt` of the corresponding checklist instances seeded in spec 5.2.

| Table | Key fields |
|---|---|
| `HrChecklistTemplate` | name, frequency (DAILY/WEEKLY/MONTHLY), ownerRole, legalEntityId?, active, version |
| `HrChecklistTemplateItem` | templateId, title, deadlineRule, completionCriteria, verificationMethod (AUTO/SELF/VERIFIER), autoRuleKey?, evidenceRule, active |
| `HrChecklistInstance` | itemId, ownerEmployeeId, legalEntityId, periodKey (`2026-12-21`, `2026-W51`, `2026-12`); **unique (itemId, ownerEmployeeId, legalEntityId, periodKey)**; dueAt, status (OPEN/DONE/AUTO_DONE/MISSED/LATE_DONE), completedAt (server-set), evidence? |
| `HrMissedDayReason` | ownerEmployeeId, dayKey (unique together), reason |
| `HrEodReport` | employeeId, dayKey (unique together), generated Json (system-filled), explanation, supportNeeded, otherWork, submittedAt (server-set, then locked) |
| `HrEodAppendix` | reportId, note, actorId, createdAt — corrections are appended |

## Phase 4: recruitment (extends `Rec*`)

```mermaid
erDiagram
  RecJobOpening ||--|| RecRequisition : position
  RecBandPolicy ||--o{ RecRequisition : deadlines
  RecRequisition ||--o{ RecManagementClock : clocks
  RecApplication ||--o{ RecStageEvent : "history (append-only)"
  RecApplication ||--o| RecExitReason : exits
  RecCandidate ||--o{ RecRelationshipDeclaration : declarations
  RecCandidate ||--o{ RecConflict : conflicts
  RecInterview ||--o{ RecScorecard : scores
  RecOffer ||--o{ RecOfferApproval : approvals
  RecCandidate ||--o{ RecBenchCandidate : bench
```

| Change | Key fields |
|---|---|
| `RecBandPolicy` | band, urgency?, complexity?, shortlistDays, offerDays, joinDays, optionalStages String[], legalEntityId? — the spec 6.2 table as editable rows; skipping a mandatory stage creates an approval |
| `RecRequisition` (new, 1:1 with `RecJobOpening`) | band (A/B/C/D/LAUNCH), urgency, ownerUserId, raisedAt, approvedAt, approvedById, jdFinalisedAt, publishedAt, shortlistDueAt, offerDueAt, joinDueAt, holdReason? |
| `RecStageEvent` | applicationId, fromStage, toStage, meaningful (bool), actorId, createdAt — append-only |
| `RecExitReason` | applicationId, kind (REJECTED/WITHDRAWN/NO_SHOW/OFFER_DECLINED/FAILED_TO_JOIN), reason |
| `RecRelationshipDeclaration` | candidateId, declarerUserId, stage (EVALUATION/OFFER), relationship (NONE/…), detail |
| `RecConflict` | candidateId, userId, source (DECLARED/HARD_MATCH), status (OPEN/CLEARED), independentEvaluatorId?, approverId? |
| `RecScorecard` | interviewId, interviewerId, ratings Json, submittedAt — others' scores hidden until submitted |
| `RecOfferApproval` | offerId, kind (DEPT_HEAD/BUDGET/ABOVE_BAND/LETTER), approverId, decision, decidedAt, dueAt |
| `RecBenchCandidate` | roleKey, candidateId, prescreenedAt, active |
| `RecManagementClock` | requisitionId, kind (REQUISITION_DECISION/INTERVIEW_SLOT/FEEDBACK), startedAt, dueAt, metAt? — time lost excluded from HR's score |

## Phase 5: quality of hire, scoring, integrity

```mermaid
erDiagram
  Employee ||--o{ HrHireReview : "milestones 7..180"
  Employee ||--o{ HrNewHireFeedback : gives
  Employee ||--o| HrEmployeeProbation : probation
  EmployeeJourney ||--o| HrExitDetail : "exit type"
  HrScorecardVersion ||--o{ HrScorecardResult : "scored with"
  HrScorecardResult ||--o{ HrScoreDispute : disputes
  LegalEntity ||--o{ HrStatutoryFiling : files
  LegalEntity ||--o{ HrPayrollInputSubmission : submits
  Employee ||--o{ HrGrievance : raises
```

| Table | Key fields |
|---|---|
| `HrHireReview` | employeeId, milestoneDay (7/15/30/60/90/180), dueAt, ownerEmployeeId (reporting manager), ratings Json, outcome?, submittedAt; unique (employeeId, milestoneDay) |
| `HrNewHireFeedback` | employeeId, milestoneDay, onboardingQuality, managementSupport, roleClarity |
| `HrScorecardVersion` | version, definition Json (13 KPIs, points, targets, formulas, gap defaults), effectiveFrom, createdById |
| `HrScorecardResult` | versionId, employeeId, period, legalEntityId?, kpis Json (value, points, records behind it, exclusions), total, rating, measuredPoints, shadow (bool) |
| `HrScoreDispute` | resultId, kpiKey, recordRef, reason, status, outcome |
| `HrIntegrityFlag` | kind, evidence Json, subjectEmployeeId?, status (OPEN/EXPLAINED/CORRECTED/CONFIRMED), reviewerId, outcomeNote |
| `HrStatutoryFiling` (minimum) | legalEntityId, kind (PF/ESI/PT/LWF/SE), period, dueDate, filedAt?, proof (storage ref), noticeReceived? |
| `HrPayrollInputSubmission` (minimum) | legalEntityId, period, cutoffAt, submittedAt, correctionsAfterRun Int |
| `HrGrievance` (minimum) | legalEntityId, raisedByEmployeeId, aboutEmployeeId?, type (GENERAL/DISCIPLINE/POSH), status, raisedAt, closedAt?, restricted (POSH → committee only). Disciplinary actions (KPI 12) are `type = DISCIPLINE` rows with a documented outcome |
| `HrEmployeeProbation` (side table, not a column on `Employee`) | employeeId (unique), probationEndDate, confirmedAt?, outcome? — drives probation review and confirmation (DECISIONS D23) |
| `HrExitDetail` (side table, not a column on `EmployeeJourney`) | journeyId (unique), exitType VOLUNTARY / INVOLUNTARY — for attrition |

## Phase 6: dashboards and reports

No new tables beyond `HrReportSchedule` (reportKey, recipients, frequency, format). Every number comes from one metric service (`src/lib/hr-ops/metrics.ts`) that returns both the count and the record ids, so each number opens exactly the records it counts (spec 10.5).
