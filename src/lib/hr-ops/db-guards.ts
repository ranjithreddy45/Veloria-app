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
export const GUARDS_VERSION = 3;
const VERSION_KEY = "db.guardsVersion";
const LOCK_KEY = 726_100_001; // pg advisory lock id for installing the guards

// Prisma DateTime columns are `timestamp(3)` holding UTC.
const NOW = `(now() AT TIME ZONE 'UTC')`;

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

  // Triggers (CREATE OR REPLACE TRIGGER needs Postgres 14+; production runs 17, CI 16).
  `CREATE OR REPLACE TRIGGER hr_task_event_append_only BEFORE INSERT OR UPDATE OR DELETE ON "HrTaskEvent" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  `CREATE OR REPLACE TRIGGER hr_audit_append_only BEFORE INSERT OR UPDATE OR DELETE ON "HrOpsAuditEvent" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  `CREATE OR REPLACE TRIGGER hr_task_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrTask" FOR EACH ROW EXECUTE FUNCTION hr_task_guard()`,
  `CREATE OR REPLACE TRIGGER hr_task_extension_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrTaskExtension" FOR EACH ROW EXECUTE FUNCTION hr_task_extension_guard()`,
  `CREATE OR REPLACE TRIGGER hr_task_attachment_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrTaskAttachment" FOR EACH ROW EXECUTE FUNCTION hr_ops_immutable_row()`,
  `CREATE OR REPLACE TRIGGER hr_task_exclusion_guard BEFORE INSERT OR UPDATE OR DELETE ON "HrTaskExclusion" FOR EACH ROW EXECUTE FUNCTION hr_task_exclusion_guard()`,
  // Phase 2: delay explanations are a record of what was said — never edited or deleted.
  `CREATE OR REPLACE TRIGGER hr_delay_explanation_append_only BEFORE INSERT OR UPDATE OR DELETE ON "HrDelayExplanation" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only()`,
  ...["HrTaskEvent", "HrOpsAuditEvent", "HrTask", "HrTaskExtension", "HrTaskAttachment", "HrTaskExclusion", "HrDelayExplanation"].map(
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
