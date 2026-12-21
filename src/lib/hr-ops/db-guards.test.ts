import { describe, expect, it } from "vitest";
import { GUARDS_VERSION, HR_OPS_GUARD_SQL, REC_GUARDED_TABLES, guardMessage, isGuardError } from "./db-guards";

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
  it("phase 4: guards every recruitment table, and the ATS's stage only through its history (version 5)", () => {
    expect(GUARDS_VERSION).toBe(5);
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
});
