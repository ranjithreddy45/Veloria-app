import { describe, expect, it } from "vitest";
import { GUARDS_VERSION, HR_OPS_GUARD_SQL, P5_GUARDED_TABLES, P6_GUARDED_TABLES, REC_GUARDED_TABLES, guardMessage, isGuardError } from "./db-guards";

describe("db guards", () => {
  it("pulls the guard's sentence out of Prisma's error wrapper", () => {
    const prismaLike = new Error(
      'Invalid `prisma.hrTask.update()` invocation:\n\nError occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "P0001", message: "HROPS_GUARD: completedAt cannot be changed once set", severity: "ERROR" }) })',
    );
    expect(isGuardError(prismaLike)).toBe(true);
    expect(guardMessage(prismaLike)).toBe("completedAt cannot be changed once set");
    expect(isGuardError(new Error("unique constraint"))).toBe(false);
    expect(guardMessage("nope")).toBe("That change is not allowed.");
  });
  it("protects every event table and never drops data", () => {
    const sql = HR_OPS_GUARD_SQL.join("\n");
    for (const t of ["HrTaskEvent", "HrOpsAuditEvent", "HrTask", "HrTaskExtension", "HrTaskAttachment", "HrTaskExclusion", "HrDelayExplanation", "HrChecklistInstance", "HrChecklistAttachment", "HrMissedDayReason", "HrEodReport", "HrEodAppendix"]) {
      expect(sql).toContain(`ON "${t}" FOR EACH ROW`);
      expect(sql).toContain(`BEFORE TRUNCATE ON "${t}"`);
    }
    expect(sql).not.toMatch(/\bDROP\b|\bDELETE FROM\b|\bTRUNCATE "/);
  });
  it("phase 4: guards every recruitment table, and the ATS's stage only through its history", () => {
    const sql = HR_OPS_GUARD_SQL.join("\n");
    for (const t of REC_GUARDED_TABLES) {
      expect(sql).toContain(`ON "${t}" FOR EACH ROW`);
      expect(sql).toContain(`BEFORE TRUNCATE ON "${t}"`);
    }
    for (const t of ["RecStageEvent", "RecRequisitionEvent", "RecDeclaration", "RecScorecard"]) expect(sql).toMatch(new RegExp(`ON "${t}" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only`));
    expect(sql).toContain(`BEFORE INSERT OR UPDATE ON "RecApplication" FOR EACH ROW EXECUTE FUNCTION rec_application_stage_guard()`);
    expect(sql).not.toContain(`BEFORE TRUNCATE ON "RecApplication"`); // the ATS's own table keeps its behaviour
    expect(sql).toMatch(/decided by someone other than the person who asked/);
    expect(sql).toMatch(/approved by someone other than the person who raised it/);
  });
  it("phase 4 review (L6, M7, D72): status moves, approval sanity, DB-stamped clocks closed once", () => {
    const sql = HR_OPS_GUARD_SQL.join("\n");
    expect(sql).toMatch(/a requisition can''t move from % to %/);
    expect(sql).toMatch(/the hiring clock starts at approval or at the signing date/);
    expect(sql).toMatch(/the hiring deadlines must follow the clock start, in order/);
    expect(sql).toContain(`NEW."approvedAt" := (now() AT TIME ZONE 'UTC')`);
    expect(sql).toContain(`NEW."startedAt" := (now() AT TIME ZONE 'UTC'); NEW."dueAt" := (now() AT TIME ZONE 'UTC') + len`);
    expect(sql).toMatch(/a management clock is closed once/);
    expect(sql).toMatch(/this clock was closed with its requisition/);
  });
  it("phase 5 (version 6): guards every new table; snapshots append-only; decisions once, never by the person concerned", () => {
    expect(GUARDS_VERSION).toBeGreaterThanOrEqual(7);
    const sql = HR_OPS_GUARD_SQL.join("\n");
    for (const t of P5_GUARDED_TABLES) {
      expect(sql).toContain(`ON "${t}" FOR EACH ROW`);
      expect(sql).toContain(`BEFORE TRUNCATE ON "${t}"`);
    }
    for (const t of ["HrScorecardVersion", "HrScorecardSnapshot", "HrHireReviewAppendix", "HrStatutoryNotice", "HrPayrollCorrection", "HrNewHireFeedback", "HrHireLink"]) {
      expect(sql).toMatch(new RegExp(`ON "${t}" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only`));
    }
    expect(sql).toMatch(/decided by someone other than the person who raised it or is scored/);
    expect(sql).toMatch(/reviewed by someone other than the person concerned/);
    expect(sql).toMatch(/a submitted review is locked/);
    expect(sql).toMatch(/marked filed only with proof/);
    expect(sql).toMatch(/a grievance never changes what was raised/);
    expect(sql).not.toMatch(/\bDROP\b|\bDELETE FROM\b/);
  });
  it("phase 6 (version 9 after review R10): report runs and recruitment costs append-only; schedules never deleted", () => {
    expect(GUARDS_VERSION).toBeGreaterThanOrEqual(9);
    const sql = HR_OPS_GUARD_SQL.join("\n");
    for (const t of P6_GUARDED_TABLES) {
      expect(sql).toContain(`ON "${t}" FOR EACH ROW`);
      expect(sql).toContain(`BEFORE TRUNCATE ON "${t}"`);
    }
    expect(sql).toMatch(/ON "HrReportRun" FOR EACH ROW EXECUTE FUNCTION hr_ops_append_only/);
    expect(sql).toMatch(/report schedules are never deleted/);
    expect(sql).toMatch(/a reversal is the opposite amount in the same company/);
    expect(sql).toMatch(/a cost is reversed once/);
    expect(sql).toMatch(/a reversal has the same date, requisition and kind as the cost it reverses/);
    expect(sql).not.toContain(`"HrSavedView"`);
    expect(sql).not.toMatch(/\bDROP\b|\bDELETE FROM\b/);
  });
  it("S-1 (version 10): a grievance is never closed by the person it is about, anyone up their line (a CEO excepted, not for POSH) or anyone below them", () => {
    expect(GUARDS_VERSION).toBeGreaterThanOrEqual(10);
    const sql = HR_OPS_GUARD_SQL.join("\n");
    const fn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION hr_grievance_guard()"), sql.indexOf("CREATE OR REPLACE FUNCTION hr_report_schedule_guard()"));
    expect(fn).toMatch(/never closed by the person it is about or anyone above them in their reporting line/);
    expect(fn).toMatch(/never closed by someone who reports to the person it is about/);
    expect(fn).toContain(`WHERE e."id" = NEW."aboutEmployeeId"`);
    expect(fn).toContain(`up."userId" = NEW."closedById"`);
    expect(fn).toContain(`up.depth = 0 OR NEW."type" = 'POSH'`);
    expect(fn).toContain(`gr."role" = 'CEO' AND gr."revokedAt" IS NULL`);
    expect(fn.match(/up\.depth < 25/g)).toHaveLength(2);
    expect(sql).not.toMatch(/\bDROP\b|\bDELETE FROM\b/);
  });
});

describe("version 11: a requisition's raiser approves only when nobody else holds Management", () => {
  it("keeps the rule, with the one exception, inside the requisition guard", () => {
    expect(GUARDS_VERSION).toBe(11);
    const sql = HR_OPS_GUARD_SQL.join("\n");
    expect(sql).toMatch(/a requisition is approved by someone other than the person who raised it/);
    expect(sql).toMatch(/NEW."decidedById" = OLD."raisedById" AND EXISTS \(/);
    expect(sql).toMatch(/g."role"::text IN \('CEO', 'MANAGEMENT'\) AND g."userId" <> OLD."raisedById"/);
  });
});
