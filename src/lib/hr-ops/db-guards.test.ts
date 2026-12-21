import { describe, expect, it } from "vitest";
import { HR_OPS_GUARD_SQL, guardMessage, isGuardError } from "./db-guards";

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
});
