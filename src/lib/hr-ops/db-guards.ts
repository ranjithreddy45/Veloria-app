// ============================================================
// HR-ops database guards (spec 2.3, AC 7). Postgres triggers that hold even
// against a direct UPDATE/DELETE by the application's own database user:
//
//  • HrTaskEvent, HrOpsAuditEvent — append-only; createdAt set by the DB.
//  • HrTask — never deleted; code, assignedAt, assignedBy, originalDueAt
//    fixed; acknowledged/submitted/completed/verified/cancelled times are set
//    from the DB clock when first written, never changed, and cleared only
//    when the task is reopened (the history keeps the old values); the due
//    date moves only together with an extension count +1; a cancelled task is
//    frozen and a completed one can only be reopened or commented on.
//  • HrTaskExtension — decided once; never deleted.
//  • HrTaskAttachment — evidence is never altered or deleted.
//  • HrTaskExclusion — never deleted; only its end time can be set, once.
//  • Phase 3: checklist items, end-of-day reports (see below).
//  • Phase 4 (recruitment): stage history, requisition history, declarations
//    and scorecards append-only; a requisition's raise/approval/deadlines,
//    clocks, delay flags, conflicts, approvals, evaluator assignments and
//    bench entries stamped by the DB and changed only in the allowed ways;
//    an application's recorded stage changes only with its history row.
//  • Phase 5 (quality of hire, scorecard, integrity): scorecard versions and
//    snapshots, hire links, new-employee feedback, review corrections,
//    statutory notices and payroll corrections append-only; disputes, flags,
//    reviews, filings, grievances, probation and exit types stamped by the
//    DB and decided once — never by the person they concern.
//    S-1 (version 10): a grievance is never closed by the person it is about,
//    by anyone above them in their reporting line (a CEO of the company
//    excepted, except for POSH), or by anyone who reports to them.
//  • Phase 6 (dashboards and reports): report runs and recruitment costs
//    append-only (a cost is corrected by a reversing row of the opposite
//    amount); a report schedule is never deleted (switch it off), its report
//    and creator never change.
//
// `prisma db push` cannot create triggers, so this runs idempotently: from
// prisma/bootstrap.ts and, because production deploys do not run bootstrap,
// lazily once per server process before the first HR-ops write (the same
// approach as the finance ledger guard, installLedgerGuard()). Every refusal
// raises an error whose message starts with HROPS_GUARD, so the app can show
// it and log the attempt. The undo is docs/hr-ops/migrations/phase-1.down.sql.
// ============================================================

import type { PrismaClient } from "@prisma/client";

export const GUARD_PREFIX = "HROPS_GUARD";
/** Bump when HR_OPS_GUARD_SQL changes, so running processes reinstall once. */
export const GUARDS_VERSION = 11;
const VERSION_KEY = "db.guardsVersion";
const LOCK_KEY = 726_100_001; // pg advisory lock id for installing the guards

// Prisma DateTime columns are `timestamp(3)` holding UTC.
const NOW = `(now() AT TIME ZONE 'UTC')`;

/** Tables that refuse TRUNCATE (every guarded HR-ops table). */
export const HR_OPS_GUARDED_TABLES = ["HrTaskEvent", "HrOpsAuditEvent", "HrTask", "HrTaskExtension", "HrTaskAttachment", "HrTaskExclusion", "HrDelayExplanation", "HrChecklistInstance", "HrChecklistAttachment", "HrMissedDayReason", "HrEodReport", "HrEodAppendix"];
/** Phase 4's new tables (the ATS's own RecApplication only gets the stage guard, not a truncate guard). */
export const REC_GUARDED_TABLES = ["RecStageEvent", "RecRequisitionEvent", "RecDeclaration", "RecScorecard", "RecRequisition", "RecManagementClock", "RecDelayFlag", "RecConflict", "RecApproval", "RecEvaluatorAssignment", "RecBenchEntry"];
/** Phase 5's new tables. */
export const P5_GUARDED_TABLES = [
  "HrScorecardVersion", "HrScorecardSnapshot", "HrScoreDispute", "HrIntegrityFlag", "HrHireReview", "HrHireReviewAppendix", "HrNewHireFeedback", "HrHireLink",
  "HrEmployeeProbation", "HrExitDetail", "HrStatutoryFiling", "HrStatutoryNotice", "HrPayrollCorrection", "HrGrievance",
];
/** Phase 6's new tables (HrSavedView is the owner's own and is not guarded). */
export const P6_GUARDED_TABLES = ["HrReportSchedule", "HrReportRun", "HrRecruitmentCost"];
/** Append-only (insert, never update or delete; createdAt from the DB). */
const P5_APPEND_ONLY = ["HrScorecardVersion", "HrScorecardSnapshot", "HrHireReviewAppendix", "HrStatutoryNotice", "HrPayrollCorrection", "HrNewHireFeedback", "HrHireLink"];

/**
 * D121: an entry the HR Head recorded with a value they are scored on carries
 * needsConfirmation; management (not the recorder) confirms it once, at the
 * database's time. Whether it needs confirmation never changes.
 */
const confirmationSql = (recorder: string) => `
     IF NEW."needsConfirmation" IS DISTINCT FROM OLD."needsConfirmation" THEN RAISE EXCEPTION '${GUARD_PREFIX}: whether an entry needs confirmation never changes'; END IF;
     IF NEW."confirmedById" IS DISTINCT FROM OLD."confirmedById" OR NEW."confirmedAt" IS DISTINCT FROM OLD."confirmedAt" THEN
       IF OLD."confirmedAt" IS NOT NULL OR OLD."confirmedById" IS NOT NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: an entry is confirmed once'; END IF;
       IF NOT NEW."needsConfirmation" THEN RAISE EXCEPTION '${GUARD_PREFIX}: this entry needs no confirmation'; END IF;
       IF NEW."confirmedById" IS NULL OR NEW."confirmedById" = NEW."${recorder}" THEN RAISE EXCEPTION '${GUARD_PREFIX}: an entry is confirmed by someone other than who recorded it'; END IF;
       NEW."confirmedAt" := ${NOW};
     END IF;`;

export const HR_OPS_GUARD_SQL: string[] = [
  `CREATE SEQUENCE IF NOT EXISTS hr_task_code_seq START 1`,

  `CREATE OR REPLACE FUNCTION hr_ops_append_only() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'INSERT' THEN
       NEW."createdAt" := ${NOW};
       RETURN NEW;
     END IF;
     RAISE EXCEPTION '${GUARD_PREFIX}: % is append-only — % refused', TG_TABLE_NAME, TG_OP;
   END $f$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION hr_ops_no_truncate() RETURNS trigger AS $f$
   BEGIN
     RAISE EXCEPTION '${GUARD_PREFIX}: % cannot be truncated', TG_TABLE_NAME;
   END $f$ LANGUAGE plpgsql`,

  // A server-stamped time: NULL → value takes the DB clock; value → other value is refused;
  // value → NULL only when the task is being reopened.
  `CREATE OR REPLACE FUNCTION hr_ops_stamp(old_v timestamp, new_v timestamp, new_status text, col text, clearable boolean)
   RETURNS timestamp AS $f$
   BEGIN
     IF old_v IS NULL AND new_v IS NOT NULL THEN RETURN ${NOW}; END IF;
     IF old_v IS NOT NULL AND new_v IS NULL THEN
       IF clearable AND new_status = 'REOPENED' THEN RETURN NULL; END IF;
       RAISE EXCEPTION '${GUARD_PREFIX}: % cannot be cleared', col;
     END IF;
     IF old_v IS NOT NULL AND new_v IS DISTINCT FROM old_v THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: % cannot be changed once set', col;
     END IF;
     RETURN new_v;
   END $f$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION hr_task_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: tasks are never deleted — cancel with a reason instead';
     END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."assignedAt" := ${NOW};
       NEW."createdAt" := ${NOW};
       NEW."currentDueAt" := NEW."originalDueAt";
       NEW."extensionCount" := 0;
       NEW."acknowledgedAt" := NULL; NEW."submittedAt" := NULL; NEW."completedAt" := NULL;
       NEW."verifiedAt" := NULL; NEW."cancelledAt" := NULL;
       RETURN NEW;
     END IF;
     -- UPDATE
     IF OLD."status" = 'CANCELLED' THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a cancelled task cannot be changed';
     END IF;
     IF NEW."code" IS DISTINCT FROM OLD."code"
        OR NEW."assignedAt" IS DISTINCT FROM OLD."assignedAt"
        OR NEW."assignedById" IS DISTINCT FROM OLD."assignedById"
        OR NEW."originalDueAt" IS DISTINCT FROM OLD."originalDueAt"
        OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: code, assignment time, assigner and original deadline never change';
     END IF;
     IF NEW."extensionCount" < OLD."extensionCount" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: the extension count cannot go down';
     END IF;
     IF NEW."currentDueAt" IS DISTINCT FROM OLD."currentDueAt" AND NEW."extensionCount" <> OLD."extensionCount" + 1 THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: the deadline changes only through an approved extension';
     END IF;
     IF OLD."status" = 'COMPLETED' THEN
       IF NEW."status" NOT IN ('COMPLETED', 'REOPENED') THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a completed task can only be reopened';
       END IF;
       IF NEW."status" = 'COMPLETED' AND (
            NEW."title" IS DISTINCT FROM OLD."title" OR NEW."description" IS DISTINCT FROM OLD."description"
            OR NEW."assigneeEmployeeId" IS DISTINCT FROM OLD."assigneeEmployeeId" OR NEW."categoryId" IS DISTINCT FROM OLD."categoryId"
            OR NEW."priority" IS DISTINCT FROM OLD."priority" OR NEW."currentDueAt" IS DISTINCT FROM OLD."currentDueAt"
            OR NEW."verificationStatus" IS DISTINCT FROM OLD."verificationStatus" OR NEW."verifiedById" IS DISTINCT FROM OLD."verifiedById"
            OR NEW."evidenceRequired" IS DISTINCT FROM OLD."evidenceRequired" OR NEW."latestUpdate" IS DISTINCT FROM OLD."latestUpdate") THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a completed task can only be reopened or commented on';
       END IF;
     END IF;
     NEW."acknowledgedAt" := hr_ops_stamp(OLD."acknowledgedAt", NEW."acknowledgedAt", NEW."status"::text, 'acknowledgedAt', false);
     NEW."submittedAt"    := hr_ops_stamp(OLD."submittedAt",    NEW."submittedAt",    NEW."status"::text, 'submittedAt', true);
     NEW."completedAt"    := hr_ops_stamp(OLD."completedAt",    NEW."completedAt",    NEW."status"::text, 'completedAt', true);
     NEW."verifiedAt"     := hr_ops_stamp(OLD."verifiedAt",     NEW."verifiedAt",     NEW."status"::text, 'verifiedAt', true);
     NEW."cancelledAt"    := hr_ops_stamp(OLD."cancelledAt",    NEW."cancelledAt",    NEW."status"::text, 'cancelledAt', false);
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION hr_task_extension_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: extension requests are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."createdAt" := ${NOW}; NEW."status" := 'PENDING'; NEW."decidedAt" := NULL; NEW."decidedById" := NULL;
       RETURN NEW;
     END IF;
     IF OLD."status" <> 'PENDING' THEN RAISE EXCEPTION '${GUARD_PREFIX}: a decided extension cannot be changed'; END IF;
     IF NEW."taskId" IS DISTINCT FROM OLD."taskId" OR NEW."requestedDueAt" IS DISTINCT FROM OLD."requestedDueAt"
        OR NEW."reason" IS DISTINCT FROM OLD."reason" OR NEW."requestedById" IS DISTINCT FROM OLD."requestedById" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: an extension request cannot be edited';
     END IF;
     IF NEW."status" <> 'PENDING' THEN NEW."decidedAt" := ${NOW}; END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION hr_ops_immutable_row() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'INSERT' THEN NEW."createdAt" := ${NOW}; RETURN NEW; END IF;
     RAISE EXCEPTION '${GUARD_PREFIX}: % rows are never changed or deleted', TG_TABLE_NAME;
   END $f$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION hr_task_exclusion_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: exclusions are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN NEW."createdAt" := ${NOW}; RETURN NEW; END IF;
     IF OLD."endedAt" IS NOT NULL OR NEW."taskId" IS DISTINCT FROM OLD."taskId" OR NEW."startedAt" IS DISTINCT FROM OLD."startedAt"
        OR NEW."reason" IS DISTINCT FROM OLD."reason" OR NEW."confirmedById" IS DISTINCT FROM OLD."confirmedById" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: only the end of an open exclusion can be set';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Phase 3: a checklist item's identity and deadline never change; its completion
  // time is the DB's clock; the DB decides on time vs late (a MISSED item can
  // only ever close late, spec 5.1); a completion is undone only by a verifier's
  // rejection; an item is marked missed only once its period is over.
  `CREATE OR REPLACE FUNCTION hr_checklist_instance_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: checklist items are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       IF NEW."dueAt" > NEW."periodEndsAt" THEN RAISE EXCEPTION '${GUARD_PREFIX}: a checklist item is due within its period'; END IF;
       NEW."createdAt" := ${NOW}; NEW."status" := 'OPEN'; NEW."completedAt" := NULL; NEW."completedById" := NULL;
       NEW."verificationStatus" := 'NOT_SUBMITTED'; NEW."verifiedAt" := NULL; NEW."verifiedById" := NULL;
       RETURN NEW;
     END IF;
     IF NEW."itemId" IS DISTINCT FROM OLD."itemId" OR NEW."itemVersion" IS DISTINCT FROM OLD."itemVersion"
        OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."frequency" IS DISTINCT FROM OLD."frequency"
        OR NEW."verification" IS DISTINCT FROM OLD."verification" OR NEW."evidenceRule" IS DISTINCT FROM OLD."evidenceRule"
        OR NEW."completionCriteria" IS DISTINCT FROM OLD."completionCriteria" OR NEW."autoRuleKey" IS DISTINCT FROM OLD."autoRuleKey"
        OR NEW."ownerEmployeeId" IS DISTINCT FROM OLD."ownerEmployeeId" OR NEW."legalEntityId" IS DISTINCT FROM OLD."legalEntityId"
        OR NEW."periodKey" IS DISTINCT FROM OLD."periodKey" OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt"
        OR NEW."periodEndsAt" IS DISTINCT FROM OLD."periodEndsAt" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a checklist item''s owner, company, period, rules and deadline never change';
     END IF;
     IF OLD."verificationStatus" = 'VERIFIED' AND (NEW."verificationStatus" IS DISTINCT FROM OLD."verificationStatus" OR NEW."completedAt" IS DISTINCT FROM OLD."completedAt") THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a verified checklist item cannot be changed';
     END IF;
     IF OLD."completedAt" IS NULL AND NEW."completedAt" IS NOT NULL THEN
       NEW."completedAt" := ${NOW};
       IF NEW."status" NOT IN ('DONE', 'AUTO_DONE', 'LATE_DONE') THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a completion needs a done status';
       END IF;
       IF (NEW."status" = 'AUTO_DONE') <> (NEW."completedById" IS NULL) THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: only the system completes an item automatically, and only automatically without a person';
       END IF;
       IF (NEW."status" = 'AUTO_DONE') <> (NEW."verification" = 'AUTO') THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: only an automatic item completes automatically, and an automatic item only that way';
       END IF;
       IF OLD."status" = 'MISSED' OR NEW."completedAt" > NEW."dueAt" THEN NEW."status" := 'LATE_DONE'; END IF;
     ELSIF OLD."completedAt" IS NOT NULL AND NEW."completedAt" IS NULL THEN
       IF OLD."verificationStatus" <> 'PENDING' OR NEW."verificationStatus" <> 'REJECTED' OR NEW."status" NOT IN ('OPEN', 'MISSED') THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a completion is undone only when a verifier rejects one waiting for verification';
       END IF;
       IF NEW."status" = 'MISSED' AND NEW."periodEndsAt" > ${NOW} THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: an item is missed only after its period ends';
       END IF;
     ELSIF NEW."completedAt" IS DISTINCT FROM OLD."completedAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: completedAt cannot be changed once set';
     ELSIF NEW."status" IS DISTINCT FROM OLD."status" THEN
       IF NOT (OLD."status" = 'OPEN' AND NEW."status" = 'MISSED') THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a checklist item changes status only by being completed, missed or rejected';
       END IF;
       IF NEW."periodEndsAt" > ${NOW} THEN RAISE EXCEPTION '${GUARD_PREFIX}: an item is missed only after its period ends'; END IF;
     END IF;
     IF OLD."completedAt" IS NOT NULL AND NEW."completedAt" IS NOT NULL AND (
          NEW."note" IS DISTINCT FROM OLD."note" OR NEW."completedById" IS DISTINCT FROM OLD."completedById" OR NEW."autoDetail" IS DISTINCT FROM OLD."autoDetail") THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a completed checklist item cannot be edited';
     END IF;
     IF NEW."verificationStatus" IS DISTINCT FROM OLD."verificationStatus" AND NEW."verificationStatus" IN ('VERIFIED', 'REJECTED') THEN
       NEW."verifiedAt" := ${NOW};
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // The end-of-day report is written once, on submit, and locked (spec 7).
  `CREATE OR REPLACE FUNCTION hr_eod_report_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'INSERT' THEN NEW."createdAt" := ${NOW}; NEW."submittedAt" := ${NOW}; RETURN NEW; END IF;
     RAISE EXCEPTION '${GUARD_PREFIX}: a submitted end-of-day report is locked — add a correction instead';
   END $f$ LANGUAGE plpgsql`,

  // Phase 4: a requisition is raised once, approved once by someone other than the raiser (the
  // DB stamps the time); band and deadlines are frozen at approval and move only by the time spent
  // on hold, which the DB measures itself; milestones and steps are set once; a filled or cancelled
  // requisition is frozen; nothing is deleted.
  `CREATE OR REPLACE FUNCTION rec_requisition_guard() RETURNS trigger AS $f$
   DECLARE shift interval;
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: requisitions are never deleted — cancel with a reason instead'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."raisedAt" := ${NOW}; NEW."createdAt" := ${NOW}; NEW."status" := 'RAISED';
       NEW."approvedAt" := NULL; NEW."decidedById" := NULL; NEW."clockStartAt" := NULL; NEW."policyKey" := NULL;
       NEW."shortlistDueAt" := NULL; NEW."offerDueAt" := NULL; NEW."joinDueAt" := NULL;
       NEW."firstShortlistAt" := NULL; NEW."offersAcceptedAt" := NULL; NEW."joinedAt" := NULL;
       NEW."jdFinalisedAt" := NULL; NEW."publishedAt" := NULL; NEW."heldAt" := NULL; NEW."heldMinutes" := 0; NEW."closedAt" := NULL;
       RETURN NEW;
     END IF;
     IF OLD."status" IN ('FILLED', 'CANCELLED') THEN RAISE EXCEPTION '${GUARD_PREFIX}: a filled or cancelled requisition cannot be changed'; END IF;
     -- Status moves (D72): raised → approved/cancelled; running → a later step, hold, filled or cancelled; hold → running or cancelled.
     IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT coalesce(
          (OLD."status" = 'RAISED' AND NEW."status" IN ('APPROVED', 'CANCELLED'))
          OR (OLD."status" = 'ON_HOLD' AND NEW."status" IN ('APPROVED', 'JD_FINALISED', 'PUBLISHED', 'SOURCING', 'CANCELLED'))
          OR (OLD."status" IN ('APPROVED', 'JD_FINALISED', 'PUBLISHED', 'SOURCING') AND (NEW."status" IN ('ON_HOLD', 'FILLED', 'CANCELLED')
              OR array_position(ARRAY['APPROVED', 'JD_FINALISED', 'PUBLISHED', 'SOURCING']::text[], NEW."status"::text)
                 > array_position(ARRAY['APPROVED', 'JD_FINALISED', 'PUBLISHED', 'SOURCING']::text[], OLD."status"::text))),
          false) THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a requisition can''t move from % to %', OLD."status", NEW."status";
     END IF;
     IF NEW."jobOpeningId" IS DISTINCT FROM OLD."jobOpeningId" OR NEW."legalEntityId" IS DISTINCT FROM OLD."legalEntityId"
        OR NEW."raisedAt" IS DISTINCT FROM OLD."raisedAt" OR NEW."raisedById" IS DISTINCT FROM OLD."raisedById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a requisition''s position, company and raiser never change';
     END IF;
     -- Approval: once, from RAISED, by someone other than the raiser, with its deadlines.
     IF OLD."approvedAt" IS NULL AND NEW."approvedAt" IS NOT NULL THEN
       IF OLD."status" <> 'RAISED' OR NEW."status" <> 'APPROVED' THEN RAISE EXCEPTION '${GUARD_PREFIX}: a requisition is approved once, while it waits for approval'; END IF;
       -- v11 (owner decision 22 Dec): the raiser may approve only when nobody else holds Management for the company.
      IF NEW."decidedById" IS NULL OR (NEW."decidedById" = OLD."raisedById" AND EXISTS (
           SELECT 1 FROM "HrOpsRoleGrant" g JOIN "User" u ON u."id" = g."userId"
           WHERE g."revokedAt" IS NULL AND u."isActive" AND g."role"::text IN ('CEO', 'MANAGEMENT') AND g."userId" <> OLD."raisedById"
             AND (g."legalEntityId" IS NULL OR g."legalEntityId" = OLD."legalEntityId") AND g."departmentId" IS NULL AND g."location" IS NULL)) THEN
        RAISE EXCEPTION '${GUARD_PREFIX}: a requisition is approved by someone other than the person who raised it';
      END IF;
       IF NEW."clockStartAt" IS NULL OR NEW."shortlistDueAt" IS NULL OR NEW."offerDueAt" IS NULL OR NEW."joinDueAt" IS NULL OR NEW."policyKey" IS NULL THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: approval sets the hiring deadlines';
       END IF;
       -- The clock starts at approval or at the signing date; the deadlines follow it, in order, within a year (D72).
       IF NEW."clockStartAt" IS DISTINCT FROM NEW."signingDate" AND abs(extract(epoch FROM (NEW."clockStartAt" - ${NOW}))) > 600 THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: the hiring clock starts at approval or at the signing date';
       END IF;
       IF NOT (NEW."clockStartAt" <= NEW."shortlistDueAt" AND NEW."shortlistDueAt" <= NEW."offerDueAt" AND NEW."offerDueAt" <= NEW."joinDueAt"
               AND NEW."joinDueAt" <= NEW."clockStartAt" + interval '400 days') THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: the hiring deadlines must follow the clock start, in order';
       END IF;
       NEW."approvedAt" := ${NOW};
     ELSIF NEW."approvedAt" IS DISTINCT FROM OLD."approvedAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: the approval time never changes';
     ELSIF OLD."status" = 'RAISED' AND NEW."status" NOT IN ('RAISED', 'CANCELLED') THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a requisition starts only once management approves it';
     END IF;
     IF OLD."status" = 'RAISED' AND NEW."status" = 'CANCELLED' AND NEW."decidedById" IS NOT NULL AND NEW."decidedById" = OLD."raisedById" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a requisition is declined by someone other than the person who raised it';
     END IF;
     -- Hold: the DB stamps when it began and, on leaving it, adds the time held and moves every deadline by exactly that.
     IF NEW."status" = 'ON_HOLD' AND OLD."status" <> 'ON_HOLD' THEN
       IF OLD."approvedAt" IS NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: only an approved requisition can be put on hold'; END IF;
       IF coalesce(btrim(NEW."holdReason"), '') = '' THEN RAISE EXCEPTION '${GUARD_PREFIX}: putting a requisition on hold needs a reason'; END IF;
       NEW."heldAt" := ${NOW};
     ELSIF OLD."status" = 'ON_HOLD' AND NEW."status" <> 'ON_HOLD' THEN
       shift := date_trunc('minute', ${NOW} - OLD."heldAt");
       NEW."heldMinutes" := OLD."heldMinutes" + (extract(epoch FROM shift) / 60)::int;
       NEW."shortlistDueAt" := OLD."shortlistDueAt" + shift;
       NEW."offerDueAt" := OLD."offerDueAt" + shift;
       NEW."joinDueAt" := OLD."joinDueAt" + shift;
       NEW."heldAt" := NULL;
     ELSIF NEW."heldAt" IS DISTINCT FROM OLD."heldAt" OR NEW."heldMinutes" IS DISTINCT FROM OLD."heldMinutes" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: time on hold is measured by the database';
     END IF;
     IF OLD."approvedAt" IS NOT NULL THEN
       IF NEW."band" IS DISTINCT FROM OLD."band" OR NEW."urgency" IS DISTINCT FROM OLD."urgency" OR NEW."complexity" IS DISTINCT FROM OLD."complexity"
          OR NEW."policyKey" IS DISTINCT FROM OLD."policyKey" OR NEW."shortlistDays" IS DISTINCT FROM OLD."shortlistDays"
          OR NEW."offerDays" IS DISTINCT FROM OLD."offerDays" OR NEW."joinDays" IS DISTINCT FROM OLD."joinDays"
          OR NEW."clockStartAt" IS DISTINCT FROM OLD."clockStartAt" OR NEW."signingDate" IS DISTINCT FROM OLD."signingDate" OR NEW."decidedById" IS DISTINCT FROM OLD."decidedById" THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: band and deadlines are fixed when the requisition is approved';
       END IF;
       IF NOT (OLD."status" = 'ON_HOLD' AND NEW."status" <> 'ON_HOLD') AND (NEW."shortlistDueAt" IS DISTINCT FROM OLD."shortlistDueAt"
          OR NEW."offerDueAt" IS DISTINCT FROM OLD."offerDueAt" OR NEW."joinDueAt" IS DISTINCT FROM OLD."joinDueAt") THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: hiring deadlines move only by the time the requisition was on hold';
       END IF;
     END IF;
     -- Milestones (from the stage history) and position steps are set once.
     IF (OLD."firstShortlistAt" IS NOT NULL AND NEW."firstShortlistAt" IS DISTINCT FROM OLD."firstShortlistAt")
        OR (OLD."offersAcceptedAt" IS NOT NULL AND NEW."offersAcceptedAt" IS DISTINCT FROM OLD."offersAcceptedAt")
        OR (OLD."joinedAt" IS NOT NULL AND NEW."joinedAt" IS DISTINCT FROM OLD."joinedAt") THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a hiring milestone is recorded once';
     END IF;
     IF OLD."jdFinalisedAt" IS NULL AND NEW."jdFinalisedAt" IS NOT NULL THEN NEW."jdFinalisedAt" := ${NOW};
     ELSIF NEW."jdFinalisedAt" IS DISTINCT FROM OLD."jdFinalisedAt" THEN RAISE EXCEPTION '${GUARD_PREFIX}: the JD-finalised time is recorded once'; END IF;
     IF OLD."publishedAt" IS NULL AND NEW."publishedAt" IS NOT NULL THEN NEW."publishedAt" := ${NOW};
     ELSIF NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt" THEN RAISE EXCEPTION '${GUARD_PREFIX}: the published time is recorded once'; END IF;
     IF NEW."status" = 'FILLED' AND NEW."joinedAt" IS NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: a requisition is filled only when its positions have joined'; END IF;
     IF NEW."status" = 'CANCELLED' AND coalesce(btrim(NEW."closeReason"), '') = '' THEN RAISE EXCEPTION '${GUARD_PREFIX}: cancelling a requisition needs a reason'; END IF;
     IF NEW."status" IN ('FILLED', 'CANCELLED') THEN NEW."closedAt" := ${NOW};
     ELSIF NEW."closedAt" IS DISTINCT FROM OLD."closedAt" THEN RAISE EXCEPTION '${GUARD_PREFIX}: the closing time is set by the database'; END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Management clocks: started at the DB's time (the app gives only the length);
  // start and due never change; met once or closed once (with the requisition), at the DB's time.
  `CREATE OR REPLACE FUNCTION rec_clock_guard() RETURNS trigger AS $f$
   DECLARE len interval;
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: management clocks are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       len := NEW."dueAt" - NEW."startedAt";
       IF len IS NULL OR len <= interval '0' OR len > interval '720 hours' THEN RAISE EXCEPTION '${GUARD_PREFIX}: a management clock runs 1 to 720 hours'; END IF;
       NEW."createdAt" := ${NOW}; NEW."startedAt" := ${NOW}; NEW."dueAt" := ${NOW} + len; NEW."metAt" := NULL; NEW."closedAt" := NULL;
       RETURN NEW;
     END IF;
     IF NEW."requisitionId" IS DISTINCT FROM OLD."requisitionId" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."subjectId" IS DISTINCT FROM OLD."subjectId"
        OR NEW."ownerUserId" IS DISTINCT FROM OLD."ownerUserId" OR NEW."startedAt" IS DISTINCT FROM OLD."startedAt" OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt"
        OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a management clock''s start and due time never change';
     END IF;
     IF OLD."metAt" IS NULL AND NEW."metAt" IS NOT NULL THEN
       IF OLD."closedAt" IS NOT NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: this clock was closed with its requisition'; END IF;
       NEW."metAt" := ${NOW};
     ELSIF NEW."metAt" IS DISTINCT FROM OLD."metAt" THEN RAISE EXCEPTION '${GUARD_PREFIX}: a management clock is met once'; END IF;
     IF OLD."closedAt" IS NULL AND NEW."closedAt" IS NOT NULL THEN
       IF OLD."metAt" IS NOT NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: a met clock is not closed again'; END IF;
       NEW."closedAt" := ${NOW};
     ELSIF NEW."closedAt" IS DISTINCT FROM OLD."closedAt" THEN RAISE EXCEPTION '${GUARD_PREFIX}: a management clock is closed once'; END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Delay flags: raised by the DB's clock; resolved once; the owner's reason written once.
  `CREATE OR REPLACE FUNCTION rec_delay_flag_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: delay flags are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."raisedAt" := ${NOW}; NEW."resolvedAt" := NULL; NEW."reason" := NULL; NEW."reasonById" := NULL; NEW."reasonAt" := NULL;
       RETURN NEW;
     END IF;
     IF NEW."requisitionId" IS DISTINCT FROM OLD."requisitionId" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."occurrence" IS DISTINCT FROM OLD."occurrence"
        OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt" OR NEW."raisedAt" IS DISTINCT FROM OLD."raisedAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a delay flag never changes what it found';
     END IF;
     IF OLD."resolvedAt" IS NULL AND NEW."resolvedAt" IS NOT NULL THEN NEW."resolvedAt" := ${NOW};
     ELSIF NEW."resolvedAt" IS DISTINCT FROM OLD."resolvedAt" THEN RAISE EXCEPTION '${GUARD_PREFIX}: a delay flag is resolved once'; END IF;
     IF OLD."reason" IS NULL AND NEW."reason" IS NOT NULL THEN
       IF NEW."reasonById" IS NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: a delay reason names who gave it'; END IF;
       NEW."reasonAt" := ${NOW};
     ELSIF NEW."reason" IS DISTINCT FROM OLD."reason" OR NEW."reasonById" IS DISTINCT FROM OLD."reasonById" OR NEW."reasonAt" IS DISTINCT FROM OLD."reasonAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a delay reason is written once';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Conflicts: a declared or referral conflict is confirmed from the start and never lifted; a hard
  // match is reviewed once, by someone other than the person matched.
  `CREATE OR REPLACE FUNCTION rec_conflict_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: conflicts of interest are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."createdAt" := ${NOW}; NEW."reviewedAt" := NULL; NEW."reviewedById" := NULL; NEW."reviewNote" := NULL;
       NEW."status" := CASE WHEN NEW."source" = 'HARD_MATCH' THEN 'OPEN'::"RecConflictStatus" ELSE 'CONFIRMED'::"RecConflictStatus" END;
       RETURN NEW;
     END IF;
     IF NEW."candidateId" IS DISTINCT FROM OLD."candidateId" OR NEW."dedupeKey" IS DISTINCT FROM OLD."dedupeKey" OR NEW."userId" IS DISTINCT FROM OLD."userId"
        OR NEW."employeeId" IS DISTINCT FROM OLD."employeeId" OR NEW."source" IS DISTINCT FROM OLD."source" OR NEW."detail" IS DISTINCT FROM OLD."detail"
        OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a conflict of interest never changes what it records';
     END IF;
     IF NEW."status" IS DISTINCT FROM OLD."status" OR NEW."reviewedById" IS DISTINCT FROM OLD."reviewedById" OR NEW."reviewNote" IS DISTINCT FROM OLD."reviewNote" THEN
       IF OLD."status" <> 'OPEN' OR NEW."status" NOT IN ('CONFIRMED', 'DISMISSED') THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: only a possible link not yet reviewed can be confirmed or dismissed, once';
       END IF;
       IF NEW."reviewedById" IS NULL OR NEW."reviewedById" IS NOT DISTINCT FROM OLD."userId" THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a possible link is reviewed by someone other than the person matched';
       END IF;
       NEW."reviewedAt" := ${NOW};
     ELSIF NEW."reviewedAt" IS DISTINCT FROM OLD."reviewedAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: the review time is set by the database';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Approvals: requested at the DB's time, decided once, never by the person who asked.
  `CREATE OR REPLACE FUNCTION rec_approval_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: approvals are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."requestedAt" := ${NOW}; NEW."status" := 'PENDING'; NEW."decidedById" := NULL; NEW."decidedAt" := NULL; NEW."decisionNote" := NULL;
       RETURN NEW;
     END IF;
     IF OLD."status" <> 'PENDING' THEN RAISE EXCEPTION '${GUARD_PREFIX}: a decided approval cannot be changed'; END IF;
     IF NEW."subjectKey" IS DISTINCT FROM OLD."subjectKey" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."candidateId" IS DISTINCT FROM OLD."candidateId"
        OR NEW."applicationId" IS DISTINCT FROM OLD."applicationId" OR NEW."offerId" IS DISTINCT FROM OLD."offerId" OR NEW."requisitionId" IS DISTINCT FROM OLD."requisitionId"
        OR NEW."detail"::text IS DISTINCT FROM OLD."detail"::text OR NEW."reason" IS DISTINCT FROM OLD."reason" OR NEW."requestedById" IS DISTINCT FROM OLD."requestedById"
        OR NEW."requestedAt" IS DISTINCT FROM OLD."requestedAt" OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: an approval request cannot be edited';
     END IF;
     IF NEW."status" <> 'PENDING' THEN
       IF NEW."decidedById" IS NULL OR NEW."decidedById" = OLD."requestedById" THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: an approval is decided by someone other than the person who asked';
       END IF;
       NEW."decidedAt" := ${NOW};
     ELSIF NEW."decidedById" IS NOT NULL OR NEW."decidedAt" IS NOT NULL THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: an approval is decided with its decision';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Independent evaluators: assigned at the DB's time; only revoked, once.
  `CREATE OR REPLACE FUNCTION rec_evaluator_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: evaluator assignments are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN NEW."createdAt" := ${NOW}; NEW."revokedAt" := NULL; RETURN NEW; END IF;
     IF NEW."candidateId" IS DISTINCT FROM OLD."candidateId" OR NEW."userId" IS DISTINCT FROM OLD."userId" OR NEW."reason" IS DISTINCT FROM OLD."reason"
        OR NEW."assignedById" IS DISTINCT FROM OLD."assignedById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR OLD."revokedAt" IS NOT NULL THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: an evaluator assignment can only be revoked, once';
     END IF;
     IF NEW."revokedAt" IS NOT NULL THEN NEW."revokedAt" := ${NOW}; END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Bench entries: pre-screened at the DB's time; only removed (with a reason), once.
  `CREATE OR REPLACE FUNCTION rec_bench_entry_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: bench entries are never deleted — remove them with a reason'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."prescreenedAt" := ${NOW}; NEW."active" := true; NEW."removedAt" := NULL; NEW."removedById" := NULL; NEW."removedReason" := NULL;
       RETURN NEW;
     END IF;
     IF NEW."roleId" IS DISTINCT FROM OLD."roleId" OR NEW."candidateId" IS DISTINCT FROM OLD."candidateId" OR NEW."prescreenedById" IS DISTINCT FROM OLD."prescreenedById"
        OR NEW."prescreenedAt" IS DISTINCT FROM OLD."prescreenedAt" OR NEW."note" IS DISTINCT FROM OLD."note" OR OLD."active" = false THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a bench entry can only be removed, once';
     END IF;
     IF NEW."active" = false THEN
       IF NEW."removedById" IS NULL OR coalesce(btrim(NEW."removedReason"), '') = '' THEN RAISE EXCEPTION '${GUARD_PREFIX}: removing someone from the bench needs who and why'; END IF;
       NEW."removedAt" := ${NOW};
     ELSIF NEW."removedAt" IS NOT NULL OR NEW."removedById" IS NOT NULL OR NEW."removedReason" IS NOT NULL THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a bench entry is removed by setting it inactive';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // The ATS's application row: its recorded spec stage changes only in the same transaction as the
  // history row that records the move (now() is the transaction's start, so the two match exactly).
  `CREATE OR REPLACE FUNCTION rec_application_stage_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'INSERT' THEN
       IF NEW."hrStage" IS NOT NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: an application''s first recorded stage is written with its history'; END IF;
       RETURN NEW;
     END IF;
     IF NEW."hrStage" IS DISTINCT FROM OLD."hrStage" THEN
       IF NEW."hrStage" IS NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: a recorded stage cannot be cleared'; END IF;
       IF NOT EXISTS (SELECT 1 FROM "RecStageEvent" e WHERE e."applicationId" = NEW."id" AND e."toStage" = NEW."hrStage" AND e."createdAt" = CAST(${NOW} AS timestamp(3))) THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a stage changes only together with its history entry';
       END IF;
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Phase 5: a dispute or explanation never changes what it says; a dispute is decided once — not by the
  // person who raised it, nor by the person scored — and an upheld one names the revision it made.
  `CREATE OR REPLACE FUNCTION hr_score_dispute_guard() RETURNS trigger AS $f$
   DECLARE subject text;
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: disputes are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       IF NEW."kind" NOT IN ('DISPUTE', 'EXPLANATION') THEN RAISE EXCEPTION '${GUARD_PREFIX}: a dispute is a DISPUTE or an EXPLANATION'; END IF;
       IF NEW."kind" = 'DISPUTE' AND NEW."recordId" IS NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: a dispute names the record'; END IF;
       NEW."raisedAt" := ${NOW}; NEW."decidedAt" := NULL; NEW."decidedById" := NULL; NEW."decisionNote" := NULL; NEW."resultSnapshotId" := NULL;
       NEW."status" := CASE WHEN NEW."kind" = 'EXPLANATION' THEN 'NOTED'::"HrScoreDisputeStatus" ELSE 'OPEN'::"HrScoreDisputeStatus" END;
       RETURN NEW;
     END IF;
     IF NEW."snapshotId" IS DISTINCT FROM OLD."snapshotId" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."kpiKey" IS DISTINCT FROM OLD."kpiKey"
        OR NEW."recordType" IS DISTINCT FROM OLD."recordType" OR NEW."recordId" IS DISTINCT FROM OLD."recordId" OR NEW."reason" IS DISTINCT FROM OLD."reason"
        OR NEW."raisedById" IS DISTINCT FROM OLD."raisedById" OR NEW."raisedAt" IS DISTINCT FROM OLD."raisedAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a dispute never changes what it says';
     END IF;
     IF NEW."status" IS DISTINCT FROM OLD."status" OR NEW."decidedById" IS DISTINCT FROM OLD."decidedById" OR NEW."decisionNote" IS DISTINCT FROM OLD."decisionNote" THEN
       IF OLD."status" <> 'OPEN' OR NEW."status" NOT IN ('UPHELD', 'REJECTED') THEN RAISE EXCEPTION '${GUARD_PREFIX}: a dispute is decided once'; END IF;
       SELECT s."subjectUserId" INTO subject FROM "HrScorecardSnapshot" s WHERE s."id" = NEW."snapshotId";
       IF NEW."decidedById" IS NULL OR NEW."decidedById" = OLD."raisedById" OR NEW."decidedById" IS NOT DISTINCT FROM subject THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a dispute is decided by someone other than the person who raised it or is scored';
       END IF;
       IF coalesce(btrim(NEW."decisionNote"), '') = '' THEN RAISE EXCEPTION '${GUARD_PREFIX}: a dispute decision needs a note'; END IF;
       NEW."decidedAt" := ${NOW};
     ELSIF NEW."decidedAt" IS DISTINCT FROM OLD."decidedAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: the decision time is set by the database';
     END IF;
     IF NEW."resultSnapshotId" IS DISTINCT FROM OLD."resultSnapshotId" AND (OLD."resultSnapshotId" IS NOT NULL OR NEW."status" <> 'UPHELD') THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: only an upheld dispute names its new revision, once';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Integrity flags: what was found never changes; the person concerned adds one note; reviewed once,
  // from OPEN, with a note, never by the person concerned (spec 9).
  `CREATE OR REPLACE FUNCTION hr_integrity_flag_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: integrity flags are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."raisedAt" := ${NOW}; NEW."status" := 'OPEN'; NEW."subjectNote" := NULL; NEW."subjectNoteAt" := NULL;
       NEW."reviewedById" := NULL; NEW."reviewedAt" := NULL; NEW."outcomeNote" := NULL;
       RETURN NEW;
     END IF;
     IF NEW."dedupeKey" IS DISTINCT FROM OLD."dedupeKey" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."severity" IS DISTINCT FROM OLD."severity"
        OR NEW."subjectUserId" IS DISTINCT FROM OLD."subjectUserId" OR NEW."subjectEmployeeId" IS DISTINCT FROM OLD."subjectEmployeeId"
        OR NEW."legalEntityId" IS DISTINCT FROM OLD."legalEntityId" OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."detail" IS DISTINCT FROM OLD."detail"
        OR NEW."evidence"::text IS DISTINCT FROM OLD."evidence"::text OR NEW."recordIds" IS DISTINCT FROM OLD."recordIds" OR NEW."raisedAt" IS DISTINCT FROM OLD."raisedAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: an integrity flag never changes what it found';
     END IF;
     IF OLD."subjectNote" IS NULL AND NEW."subjectNote" IS NOT NULL THEN
       IF coalesce(btrim(NEW."subjectNote"), '') = '' THEN RAISE EXCEPTION '${GUARD_PREFIX}: an explanation needs words'; END IF;
       NEW."subjectNoteAt" := ${NOW};
     ELSIF NEW."subjectNote" IS DISTINCT FROM OLD."subjectNote" OR NEW."subjectNoteAt" IS DISTINCT FROM OLD."subjectNoteAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: the explanation of the person concerned is written once';
     END IF;
     IF NEW."status" IS DISTINCT FROM OLD."status" OR NEW."reviewedById" IS DISTINCT FROM OLD."reviewedById" OR NEW."outcomeNote" IS DISTINCT FROM OLD."outcomeNote" THEN
       IF OLD."status" <> 'OPEN' OR NEW."status" NOT IN ('EXPLAINED', 'CORRECTED', 'CONFIRMED') THEN RAISE EXCEPTION '${GUARD_PREFIX}: a flag is reviewed once'; END IF;
       IF NEW."reviewedById" IS NULL OR NEW."reviewedById" IS NOT DISTINCT FROM OLD."subjectUserId" THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a flag is reviewed by someone other than the person concerned';
       END IF;
       IF length(btrim(coalesce(NEW."outcomeNote", ''))) < 10 THEN RAISE EXCEPTION '${GUARD_PREFIX}: a review records what was found'; END IF;
       NEW."reviewedAt" := ${NOW};
     ELSIF NEW."reviewedAt" IS DISTINCT FROM OLD."reviewedAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: the review time is set by the database';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // New-employee reviews: the milestone and its due time never change; answers are given only by
  // submitting (DB time), once; after that only corrections (appendix rows) are added.
  `CREATE OR REPLACE FUNCTION hr_hire_review_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: reviews are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."createdAt" := ${NOW}; NEW."answers" := NULL; NEW."system" := NULL; NEW."overall" := NULL; NEW."probationOutcome" := NULL;
       NEW."submittedById" := NULL; NEW."submittedAt" := NULL;
       RETURN NEW;
     END IF;
     IF NEW."employeeId" IS DISTINCT FROM OLD."employeeId" OR NEW."legalEntityId" IS DISTINCT FROM OLD."legalEntityId" OR NEW."milestoneDay" IS DISTINCT FROM OLD."milestoneDay"
        OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt" OR NEW."form" IS DISTINCT FROM OLD."form" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a review''s milestone and due time never change';
     END IF;
     IF OLD."submittedAt" IS NOT NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: a submitted review is locked — add a correction instead'; END IF;
     IF NEW."submittedAt" IS NOT NULL THEN
       IF NEW."answers" IS NULL OR NEW."submittedById" IS NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: a review is submitted with its answers and who gave them'; END IF;
       NEW."submittedAt" := ${NOW};
     ELSIF NEW."answers" IS NOT NULL OR NEW."system" IS NOT NULL OR NEW."overall" IS NOT NULL OR NEW."probationOutcome" IS NOT NULL OR NEW."submittedById" IS NOT NULL THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: answers are recorded only by submitting the review';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION hr_probation_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: probation records are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN NEW."createdAt" := ${NOW}; NEW."outcome" := NULL; NEW."decidedById" := NULL; NEW."decidedAt" := NULL; RETURN NEW; END IF;
     IF NEW."employeeId" IS DISTINCT FROM OLD."employeeId" OR NEW."legalEntityId" IS DISTINCT FROM OLD."legalEntityId"
        OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR OLD."outcome" IS NOT NULL THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a probation decision is made once and then never changes';
     END IF;
     IF NEW."outcome" IS NOT NULL THEN
       IF NEW."outcome" NOT IN ('CONFIRMED', 'EXTENDED', 'NOT_CONFIRMED') OR NEW."decidedById" IS NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: a probation decision names its outcome and who decided'; END IF;
       -- D125: never the employee, nor anyone who reports to them (walk up from the decider).
       IF EXISTS (
         WITH RECURSIVE up AS (
           SELECT e."id", e."reportingManagerId", 0 AS depth FROM "Employee" e WHERE e."userId" = NEW."decidedById"
           UNION ALL
           SELECT m."id", m."reportingManagerId", up.depth + 1 FROM "Employee" m JOIN up ON m."id" = up."reportingManagerId" WHERE up.depth < 25
         ) SELECT 1 FROM up WHERE up."id" = NEW."employeeId"
       ) THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a probation decision is made by someone outside the employee''s own reporting line';
       END IF;
       NEW."decidedAt" := ${NOW};
     ELSIF NEW."decidedById" IS NOT NULL OR NEW."decidedAt" IS NOT NULL THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a probation decision needs its outcome';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION hr_exit_detail_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: exit records are never deleted'; END IF;
     IF NEW."exitType" NOT IN ('VOLUNTARY', 'INVOLUNTARY') THEN RAISE EXCEPTION '${GUARD_PREFIX}: an exit is voluntary or involuntary'; END IF;
     IF TG_OP = 'INSERT' THEN NEW."createdAt" := ${NOW}; NEW."correctedById" := NULL; NEW."correctedAt" := NULL; NEW."correctionNote" := NULL; NEW."confirmedById" := NULL; NEW."confirmedAt" := NULL; RETURN NEW; END IF;
     IF NEW."journeyId" IS DISTINCT FROM OLD."journeyId" OR NEW."employeeId" IS DISTINCT FROM OLD."employeeId" OR NEW."legalEntityId" IS DISTINCT FROM OLD."legalEntityId"
        OR NEW."recordedById" IS DISTINCT FROM OLD."recordedById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: an exit type is corrected at most once';
     END IF;
     IF OLD."correctedAt" IS NOT NULL AND (NEW."exitType" IS DISTINCT FROM OLD."exitType" OR NEW."correctedById" IS DISTINCT FROM OLD."correctedById"
        OR NEW."correctionNote" IS DISTINCT FROM OLD."correctionNote" OR NEW."correctedAt" IS DISTINCT FROM OLD."correctedAt") THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: an exit type is corrected at most once';
     END IF;
${confirmationSql("recordedById")}
     IF OLD."correctedAt" IS NOT NULL THEN RETURN NEW; END IF;
     IF NEW."exitType" IS DISTINCT FROM OLD."exitType" THEN
       IF NEW."correctedById" IS NULL OR coalesce(btrim(NEW."correctionNote"), '') = '' THEN RAISE EXCEPTION '${GUARD_PREFIX}: correcting an exit type needs who and why'; END IF;
       NEW."correctedAt" := ${NOW};
     ELSIF NEW."correctedById" IS DISTINCT FROM OLD."correctedById" OR NEW."correctionNote" IS DISTINCT FROM OLD."correctionNote" OR NEW."correctedAt" IS DISTINCT FROM OLD."correctedAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a correction changes the exit type';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Statutory filings: what is due never changes; filed once (DB time) with proof, then frozen.
  `CREATE OR REPLACE FUNCTION hr_statutory_filing_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: statutory filings are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."createdAt" := ${NOW}; NEW."filedAt" := NULL; NEW."filedById" := NULL; NEW."proofName" := NULL; NEW."proofMime" := NULL; NEW."proofData" := NULL;
       NEW."confirmedById" := NULL; NEW."confirmedAt" := NULL;
       RETURN NEW;
     END IF;
     IF NEW."legalEntityId" IS DISTINCT FROM OLD."legalEntityId" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."periodKey" IS DISTINCT FROM OLD."periodKey"
        OR NEW."dueDate" IS DISTINCT FROM OLD."dueDate" OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a filing''s due date never changes';
     END IF;
${confirmationSql("createdById")}
     -- Filed: locked with its proof; only a management confirmation may still be added (D121).
     IF OLD."filedAt" IS NOT NULL THEN
       IF NEW."filedAt" IS DISTINCT FROM OLD."filedAt" OR NEW."filedById" IS DISTINCT FROM OLD."filedById" OR NEW."proofName" IS DISTINCT FROM OLD."proofName"
          OR NEW."proofMime" IS DISTINCT FROM OLD."proofMime" OR NEW."proofData" IS DISTINCT FROM OLD."proofData" OR NEW."note" IS DISTINCT FROM OLD."note" THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a filed return is locked with its proof';
       END IF;
       RETURN NEW;
     END IF;
     IF NEW."filedAt" IS NOT NULL THEN
       IF NEW."filedById" IS NULL OR coalesce(NEW."proofData", '') = '' THEN RAISE EXCEPTION '${GUARD_PREFIX}: a filing is marked filed only with proof'; END IF;
       NEW."filedAt" := ${NOW};
     ELSIF NEW."filedById" IS NOT NULL OR NEW."proofData" IS NOT NULL OR NEW."proofName" IS NOT NULL OR NEW."proofMime" IS NOT NULL THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: proof is attached by marking the filing filed';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Grievances: raised at the DB's time; type, deadline and summary never change; closed once with an outcome.
  `CREATE OR REPLACE FUNCTION hr_grievance_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: grievances are never deleted'; END IF;
     IF TG_OP = 'INSERT' THEN
       NEW."createdAt" := ${NOW}; NEW."raisedAt" := ${NOW}; NEW."closedAt" := NULL; NEW."closedById" := NULL; NEW."outcomeNote" := NULL;
       NEW."confirmedById" := NULL; NEW."confirmedAt" := NULL;
       RETURN NEW;
     END IF;
     IF NEW."legalEntityId" IS DISTINCT FROM OLD."legalEntityId" OR NEW."type" IS DISTINCT FROM OLD."type" OR NEW."raisedByEmployeeId" IS DISTINCT FROM OLD."raisedByEmployeeId"
        OR NEW."aboutEmployeeId" IS DISTINCT FROM OLD."aboutEmployeeId" OR NEW."summary" IS DISTINCT FROM OLD."summary" OR NEW."raisedAt" IS DISTINCT FROM OLD."raisedAt"
        OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt" OR NEW."recordedById" IS DISTINCT FROM OLD."recordedById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a grievance never changes what was raised';
     END IF;
${confirmationSql("recordedById")}
     -- Closed: locked; only a management confirmation may still be added (D121).
     IF OLD."closedAt" IS NOT NULL THEN
       IF NEW."closedAt" IS DISTINCT FROM OLD."closedAt" OR NEW."closedById" IS DISTINCT FROM OLD."closedById" OR NEW."outcomeNote" IS DISTINCT FROM OLD."outcomeNote" THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a closed grievance is locked';
       END IF;
       RETURN NEW;
     END IF;
     IF NEW."closedAt" IS NOT NULL THEN
       IF NEW."closedById" IS NULL OR coalesce(btrim(NEW."outcomeNote"), '') = '' THEN RAISE EXCEPTION '${GUARD_PREFIX}: closing a grievance records who closed it and the outcome'; END IF;
       -- S-1 (v10): never the person it is about, nor anyone up their reporting line (a CEO grant
       -- holder for the company is the last level up and may, except for POSH), walking at most 25 levels.
       IF NEW."aboutEmployeeId" IS NOT NULL AND EXISTS (
         WITH RECURSIVE up AS (
           SELECT e."id", e."userId", e."reportingManagerId", 0 AS depth FROM "Employee" e WHERE e."id" = NEW."aboutEmployeeId"
           UNION ALL
           SELECT m."id", m."userId", m."reportingManagerId", up.depth + 1 FROM "Employee" m JOIN up ON m."id" = up."reportingManagerId" WHERE up.depth < 25
         ) SELECT 1 FROM up WHERE up."userId" = NEW."closedById"
             AND (up.depth = 0 OR NEW."type" = 'POSH' OR NOT EXISTS (
               SELECT 1 FROM "HrOpsRoleGrant" gr WHERE gr."userId" = NEW."closedById" AND gr."role" = 'CEO' AND gr."revokedAt" IS NULL
                 AND (gr."legalEntityId" IS NULL OR gr."legalEntityId" = NEW."legalEntityId") AND gr."departmentId" IS NULL AND gr."location" IS NULL))
       ) THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a grievance is never closed by the person it is about or anyone above them in their reporting line';
       END IF;
       -- Nor by anyone who reports to that person (walk up from the closer).
       IF NEW."aboutEmployeeId" IS NOT NULL AND EXISTS (
         WITH RECURSIVE up AS (
           SELECT e."id", e."reportingManagerId", 0 AS depth FROM "Employee" e WHERE e."userId" = NEW."closedById"
           UNION ALL
           SELECT m."id", m."reportingManagerId", up.depth + 1 FROM "Employee" m JOIN up ON m."id" = up."reportingManagerId" WHERE up.depth < 25
         ) SELECT 1 FROM up WHERE up."id" = NEW."aboutEmployeeId"
       ) THEN
         RAISE EXCEPTION '${GUARD_PREFIX}: a grievance is never closed by someone who reports to the person it is about';
       END IF;
       NEW."closedAt" := ${NOW};
     ELSIF NEW."closedById" IS NOT NULL OR NEW."outcomeNote" IS NOT NULL THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: an outcome is recorded by closing the grievance';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Phase 6: a schedule is switched off, never deleted; what it reports and who made it never change.
  `CREATE OR REPLACE FUNCTION hr_report_schedule_guard() RETURNS trigger AS $f$
   BEGIN
     IF TG_OP = 'DELETE' THEN RAISE EXCEPTION '${GUARD_PREFIX}: report schedules are never deleted — switch one off instead'; END IF;
     IF TG_OP = 'INSERT' THEN NEW."createdAt" := ${NOW}; RETURN NEW; END IF;
     IF NEW."reportKey" IS DISTINCT FROM OLD."reportKey" OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
       RAISE EXCEPTION '${GUARD_PREFIX}: a schedule''s report and creator never change';
     END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Phase 6: a recruitment cost is corrected by a reversing row of exactly the opposite amount, once.
  `CREATE OR REPLACE FUNCTION hr_recruitment_cost_guard() RETURNS trigger AS $f$
   DECLARE orig RECORD;
   BEGIN
     IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION '${GUARD_PREFIX}: % is append-only — % refused', TG_TABLE_NAME, TG_OP; END IF;
     NEW."createdAt" := ${NOW};
     IF NEW."reversesId" IS NULL THEN
       IF NEW."amount" <= 0 THEN RAISE EXCEPTION '${GUARD_PREFIX}: a recruitment cost is above zero'; END IF;
       RETURN NEW;
     END IF;
     SELECT * INTO orig FROM "HrRecruitmentCost" WHERE "id" = NEW."reversesId";
     IF NOT FOUND OR orig."reversesId" IS NOT NULL THEN RAISE EXCEPTION '${GUARD_PREFIX}: a reversal reverses an original cost'; END IF;
     IF NEW."amount" <> -orig."amount" OR NEW."legalEntityId" <> orig."legalEntityId" THEN RAISE EXCEPTION '${GUARD_PREFIX}: a reversal is the opposite amount in the same company'; END IF;
     -- R10 (D187): and it moves nothing — same day, same position, same kind.
     IF NEW."incurredOn" IS DISTINCT FROM orig."incurredOn" OR NEW."requisitionId" IS DISTINCT FROM orig."requisitionId" OR NEW."kind" IS DISTINCT FROM orig."kind" THEN RAISE EXCEPTION '${GUARD_PREFIX}: a reversal has the same date, requisition and kind as the cost it reverses'; END IF;
     IF EXISTS (SELECT 1 FROM "HrRecruitmentCost" WHERE "reversesId" = NEW."reversesId") THEN RAISE EXCEPTION '${GUARD_PREFIX}: a cost is reversed once'; END IF;
     RETURN NEW;
   END $f$ LANGUAGE plpgsql`,

  // Triggers (CREATE OR REPLACE TRIGGER needs Postgres 14+; production runs 17, CI 16).
  `CREATE OR REPLACE TRIGGER hr_task_event_append_only BEFORE INSERT OR UPDATE OR DELETE ON "HrTaskEvent" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  `CREATE OR REPLACE TRIGGER hr_audit_append_only BEFORE INSERT OR UPDATE OR DELETE ON "HrOpsAuditEvent" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  `CREATE OR REPLACE TRIGGER hr_task_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrTask" FOR EACH ROW EXECUTE FUNCTION hr_task_guard()`,
  `CREATE OR REPLACE TRIGGER hr_task_extension_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrTaskExtension" FOR EACH ROW EXECUTE FUNCTION hr_task_extension_guard()`,
  `CREATE OR REPLACE TRIGGER hr_task_attachment_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrTaskAttachment" FOR EACH ROW EXECUTE FUNCTION hr_ops_immutable_row()`,
  `CREATE OR REPLACE TRIGGER hr_task_exclusion_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrTaskExclusion" FOR EACH ROW EXECUTE FUNCTION hr_task_exclusion_guard()`,
  // Phase 2: delay explanations are a record of what was said — never edited or deleted.
  `CREATE OR REPLACE TRIGGER hr_delay_explanation_append_only BEFORE INSERT OR UPDATE OR DELETE ON "HrDelayExplanation" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  `CREATE OR REPLACE TRIGGER hr_checklist_instance_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrChecklistInstance" FOR EACH ROW EXECUTE FUNCTION hr_checklist_instance_guard()`,
  `CREATE OR REPLACE TRIGGER hr_checklist_attachment_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrChecklistAttachment" FOR EACH ROW EXECUTE FUNCTION hr_ops_immutable_row()`,
  `CREATE OR REPLACE TRIGGER hr_missed_day_reason_append_only BEFORE INSERT OR UPDATE OR DELETE ON "HrMissedDayReason" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  `CREATE OR REPLACE TRIGGER hr_eod_report_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrEodReport" FOR EACH ROW EXECUTE FUNCTION hr_eod_report_guard()`,
  `CREATE OR REPLACE TRIGGER hr_eod_appendix_append_only BEFORE INSERT OR UPDATE OR DELETE ON "HrEodAppendix" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  // Phase 4: recruitment.
  ...["RecStageEvent", "RecRequisitionEvent", "RecDeclaration", "RecScorecard"].map(
    (t) => `CREATE OR REPLACE TRIGGER rec_append_only BEFORE INSERT OR UPDATE OR DELETE ON "${t}" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  ),
  `CREATE OR REPLACE TRIGGER rec_requisition_guard BEFORE INSERT OR UPDATE OR DELETE ON "RecRequisition" FOR EACH ROW EXECUTE FUNCTION rec_requisition_guard()`,
  `CREATE OR REPLACE TRIGGER rec_clock_guard BEFORE INSERT OR UPDATE OR DELETE ON "RecManagementClock" FOR EACH ROW EXECUTE FUNCTION rec_clock_guard()`,
  `CREATE OR REPLACE TRIGGER rec_delay_flag_guard BEFORE INSERT OR UPDATE OR DELETE ON "RecDelayFlag" FOR EACH ROW EXECUTE FUNCTION rec_delay_flag_guard()`,
  `CREATE OR REPLACE TRIGGER rec_conflict_guard BEFORE INSERT OR UPDATE OR DELETE ON "RecConflict" FOR EACH ROW EXECUTE FUNCTION rec_conflict_guard()`,
  `CREATE OR REPLACE TRIGGER rec_approval_guard BEFORE INSERT OR UPDATE OR DELETE ON "RecApproval" FOR EACH ROW EXECUTE FUNCTION rec_approval_guard()`,
  `CREATE OR REPLACE TRIGGER rec_evaluator_guard BEFORE INSERT OR UPDATE OR DELETE ON "RecEvaluatorAssignment" FOR EACH ROW EXECUTE FUNCTION rec_evaluator_guard()`,
  `CREATE OR REPLACE TRIGGER rec_bench_entry_guard BEFORE INSERT OR UPDATE OR DELETE ON "RecBenchEntry" FOR EACH ROW EXECUTE FUNCTION rec_bench_entry_guard()`,
  `CREATE OR REPLACE TRIGGER rec_application_stage_guard BEFORE INSERT OR UPDATE ON "RecApplication" FOR EACH ROW EXECUTE FUNCTION rec_application_stage_guard()`,
  // Phase 5: quality of hire, scorecard, integrity.
  ...P5_APPEND_ONLY.map((t) => `CREATE OR REPLACE TRIGGER hr_p5_append_only BEFORE INSERT OR UPDATE OR DELETE ON "${t}" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`),
  `CREATE OR REPLACE TRIGGER hr_score_dispute_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrScoreDispute" FOR EACH ROW EXECUTE FUNCTION hr_score_dispute_guard()`,
  `CREATE OR REPLACE TRIGGER hr_integrity_flag_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrIntegrityFlag" FOR EACH ROW EXECUTE FUNCTION hr_integrity_flag_guard()`,
  `CREATE OR REPLACE TRIGGER hr_hire_review_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrHireReview" FOR EACH ROW EXECUTE FUNCTION hr_hire_review_guard()`,
  `CREATE OR REPLACE TRIGGER hr_probation_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrEmployeeProbation" FOR EACH ROW EXECUTE FUNCTION hr_probation_guard()`,
  `CREATE OR REPLACE TRIGGER hr_exit_detail_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrExitDetail" FOR EACH ROW EXECUTE FUNCTION hr_exit_detail_guard()`,
  `CREATE OR REPLACE TRIGGER hr_statutory_filing_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrStatutoryFiling" FOR EACH ROW EXECUTE FUNCTION hr_statutory_filing_guard()`,
  `CREATE OR REPLACE TRIGGER hr_grievance_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrGrievance" FOR EACH ROW EXECUTE FUNCTION hr_grievance_guard()`,
  // Phase 6: dashboards and reports.
  `CREATE OR REPLACE TRIGGER hr_report_schedule_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrReportSchedule" FOR EACH ROW EXECUTE FUNCTION hr_report_schedule_guard()`,
  `CREATE OR REPLACE TRIGGER hr_p6_append_only BEFORE INSERT OR UPDATE OR DELETE ON "HrReportRun" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  `CREATE OR REPLACE TRIGGER hr_recruitment_cost_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrRecruitmentCost" FOR EACH ROW EXECUTE FUNCTION hr_recruitment_cost_guard()`,
  ...[...HR_OPS_GUARDED_TABLES, ...REC_GUARDED_TABLES, ...P5_GUARDED_TABLES, ...P6_GUARDED_TABLES].map(
    (t) => `CREATE OR REPLACE TRIGGER hr_ops_no_truncate BEFORE TRUNCATE ON "${t}" FOR EACH STATEMENT EXECUTE FUNCTION hr_ops_no_truncate()`,
  ),
];

type Db = Pick<PrismaClient, "$transaction" | "$executeRawUnsafe" | "hrOpsSetting">;

/** Install (or refresh) every guard. Idempotent; serialised across processes by an advisory lock. */
export async function installHrOpsGuards(db: Db): Promise<void> {
  await db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`);
      for (const sql of HR_OPS_GUARD_SQL) await tx.$executeRawUnsafe(sql);
      await tx.hrOpsSetting.upsert({
        where: { key: VERSION_KEY },
        create: { key: VERSION_KEY, value: GUARDS_VERSION },
        update: { value: GUARDS_VERSION },
      });
    },
    { timeout: 30_000, maxWait: 30_000 },
  );
}

let ensured: Promise<void> | null = null;

/**
 * Once per process, before HR-ops work: skip when this guard version is
 * already installed (a one-row read), otherwise install. A failure is retried
 * on the next call. Bootstrap always reinstalls (installHrOpsGuards).
 */
export function ensureHrOpsGuards(db: Db): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      const row = await db.hrOpsSetting.findUnique({ where: { key: VERSION_KEY }, select: { value: true } }).catch(() => null);
      if (row?.value === GUARDS_VERSION) return;
      await installHrOpsGuards(db);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

/** Was this error raised by one of the guards? */
export function isGuardError(e: unknown): boolean {
  return e instanceof Error && e.message.includes(GUARD_PREFIX);
}

/** The guard's own sentence, for showing to the person (without the prefix and Prisma's wrapper). */
export function guardMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  // The guard sentences contain no quotes or backslashes, so stop at the first
  // one: that is where Prisma's error wrapper resumes.
  const hit = new RegExp(`${GUARD_PREFIX}:\\s*([^"\\\\\\n]+)`).exec(m);
  return hit ? hit[1].trim() : "That change is not allowed.";
}
