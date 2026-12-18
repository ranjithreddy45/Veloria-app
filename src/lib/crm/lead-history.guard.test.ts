import { readdirSync, readFileSync } from "fs";
import path from "path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// ============================================================
// No path may change a lead's status or owner without recording it: the history
// cannot be rebuilt afterwards. This reads every file in src, finds each write
// to Lead that sets status or assignedToId (or whose data it cannot see into),
// and fails for a file that never calls src/lib/crm/lead-history.ts.
//
// If it names your file: record the change with recordLeadChange(s) inside your
// transaction, or tryRecordLeadChange(s) after the write, and set assignedAt
// with a new owner. Add to the list below only when the write cannot touch
// either field.
//
// Its limit: it works per FILE. A second, unrecorded write in a file that
// already records one is not caught.
// ============================================================

/** Lead writes whose data is a variable, checked by hand to set neither field. */
const ALLOWED: Record<string, string> = {
  "src/actions/dedup.actions.ts": "merging contacts re-points leads by contactId only; each lead keeps its id, status, owner and history",
  "src/actions/lead-quality.actions.ts": "writes the ad quality; its status move goes through updateLeadStatus, which records it",
  "src/lib/attribution.ts": "fills blank utm fields only",
  "src/lib/push-api/leads/ingest.ts": "a repeat push fills blank event details only; new leads go through lead-capture, which records the owner",
};

const ROOT = path.resolve(__dirname, "../../..");
const WRITES = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert"]);
const TRACKED = new Set(["status", "assignedToId", "assignedTo"]);
/** Relation fields that point at Lead, for nested writes such as contact.update({ data: { leads: { create } } }). */
const LEAD_RELATIONS = new Set(["lead", "leads", "assignedLeads", "createdLeads"]);
const NESTED_WRITES = new Set(["create", "createMany", "update", "updateMany", "upsert", "connectOrCreate"]);
/** Linking a lead from the User side changes its owner without naming a column. */
const OWNER_LINKS = new Set(["connect", "disconnect", "set"]);

type Finding = { line: number; kind: "sets" | "unknown" };

const nameOf = (n: ts.PropertyName | undefined) =>
  n && (ts.isIdentifier(n) || ts.isStringLiteral(n)) ? n.text : null;

/** Does this data value set a tracked field? "unknown" when it can't be seen from here. */
function inspect(node: ts.Expression): "sets" | "unknown" | "no" {
  const worst = (all: ("sets" | "unknown" | "no")[]) =>
    all.includes("sets") ? "sets" : all.includes("unknown") ? "unknown" : "no";
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return inspect(node.expression);
  if (ts.isConditionalExpression(node)) return worst([inspect(node.whenTrue), inspect(node.whenFalse)]);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return inspect(node.right);
  if (ts.isArrayLiteralExpression(node)) return worst(node.elements.map(inspect));
  if (!ts.isObjectLiteralExpression(node)) return "unknown";
  return worst(
    node.properties.map((p) => {
      if (ts.isSpreadAssignment(p)) return inspect(p.expression);
      const name = nameOf(p.name);
      if (name === null) return "unknown"; // { [field]: value }
      return TRACKED.has(name) ? "sets" : "no";
    }),
  );
}

export function leadWrites(code: string, file = "x.ts"): Finding[] {
  const src = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Finding[] = [];
  const add = (node: ts.Node, kind: "sets" | "unknown" | "no") => {
    if (kind !== "no") out.push({ line: src.getLineAndCharacterOfPosition(node.getStart()).line + 1, kind });
  };
  const visit = (node: ts.Node) => {
    // prisma.lead.update({ data }), tx.lead.upsert({ create, update }), prisma["lead"]…
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && WRITES.has(node.expression.name.text)) {
      const model = node.expression.expression;
      const isLead =
        (ts.isPropertyAccessExpression(model) && model.name.text === "lead") ||
        (ts.isElementAccessExpression(model) && ts.isStringLiteral(model.argumentExpression) && model.argumentExpression.text === "lead");
      if (isLead) {
        const arg = node.arguments[0];
        if (!arg || !ts.isObjectLiteralExpression(arg)) add(node, "unknown");
        else
          for (const p of arg.properties) {
            if (ts.isSpreadAssignment(p)) add(node, "unknown");
            else if (["data", "create", "update"].includes(nameOf(p.name) ?? ""))
              add(node, ts.isPropertyAssignment(p) ? inspect(p.initializer) : "unknown");
          }
      }
    }
    // Nested: { leads: { updateMany: … } } inside another model's write.
    if (ts.isPropertyAssignment(node) && LEAD_RELATIONS.has(nameOf(node.name) ?? "") && ts.isObjectLiteralExpression(node.initializer)) {
      for (const p of node.initializer.properties) {
        const op = nameOf(p.name);
        if (!op || !ts.isPropertyAssignment(p)) continue;
        // (A test double such as lead: { update: vi.fn() } is not a write.)
        const value = p.initializer;
        if (!ts.isObjectLiteralExpression(value) && !ts.isArrayLiteralExpression(value)) continue;
        if (NESTED_WRITES.has(op) || (nameOf(node.name) === "assignedLeads" && OWNER_LINKS.has(op))) add(node, "sets");
      }
    }
    // Raw SQL.
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      const text = node.getText();
      if (/\b(UPDATE|INSERT\s+INTO)\s+(public\.)?"Lead"/i.test(text) && /"(status|assignedToId)"/.test(text)) add(node, "sets");
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return out;
}

/** The file imports lead-history and calls one of its recorders. */
export const records = (code: string) =>
  /from\s+["'](@\/lib\/crm|\.|\.\.?\/.*)\/lead-history["']/.test(code) && /\b(tryR|r)ecordLeadChanges?\(/.test(code);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

// One pass, shared by the tests below. Most files never mention a lead: skip the parse.
const found = new Map<string, { findings: Finding[]; recorded: boolean }>();
for (const file of sourceFiles(path.join(ROOT, "src"))) {
  const code = readFileSync(file, "utf8");
  if (!/\blead\b|\bleads\b|assignedLeads|createdLeads|"Lead"/.test(code)) continue;
  const findings = leadWrites(code, file);
  if (findings.length) found.set(path.relative(ROOT, file), { findings, recorded: records(code) });
}

describe("every lead status / owner write is recorded", () => {
  it("has no path that skips lead-history", () => {
    const skipping = [...found]
      .filter(([file, f]) => !f.recorded && !(file in ALLOWED))
      .flatMap(([file, f]) => f.findings.map((x) => `${file}:${x.line} (${x.kind === "sets" ? "sets status or owner" : "data not visible here"})`));
    expect(skipping).toEqual([]);
  });

  it("allows only files that still need it, and never one that plainly sets a tracked field", () => {
    for (const file of Object.keys(ALLOWED)) {
      const f = found.get(file);
      expect(f, `${file} no longer needs to be on the list`).toBeDefined();
      expect(f!.recorded, `${file} records history now: take it off the list`).toBe(false);
      expect(f!.findings.filter((x) => x.kind === "sets"), file).toEqual([]);
    }
  });

  it("nothing updates or deletes history rows", () => {
    const offenders = sourceFiles(path.join(ROOT, "src")).filter((f) =>
      /\bleadHistory\s*\.\s*(update|updateMany|upsert|delete|deleteMany)\b|(UPDATE|DELETE\s+FROM)\s+"LeadHistory"/i.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});

describe("the scanner itself", () => {
  const kinds = (code: string) => leadWrites(code).map((f) => f.kind);
  it("sees the shapes a write comes in", () => {
    expect(kinds(`prisma.lead.update({ where, data: { status: "WON" } })`)).toEqual(["sets"]);
    expect(kinds(`prisma.lead\n  .updateMany({ where, data: { ...(x ? { assignedToId: x } : {}) } })`)).toEqual(["sets"]);
    expect(kinds(`tx.lead.upsert({ where, create: { title }, update: { status } })`)).toEqual(["sets"]);
    expect(kinds(`tx.lead.update({ where, data: { assignedTo: { connect: { id } } } })`)).toEqual(["sets"]);
    expect(kinds(`tx.lead.update({ where, data })`)).toEqual(["unknown"]);
    expect(kinds(`tx.lead.update({ where, data: { [field]: value } })`)).toEqual(["unknown"]);
    expect(kinds(`tx.contact.update({ where, data: { leads: { updateMany: { where, data: { status } } } } })`)).toEqual(["sets"]);
    expect(kinds(`tx.user.update({ where, data: { assignedLeads: { set: [] } } })`)).toEqual(["sets"]);
    expect(kinds('db.$executeRaw`UPDATE "Lead" SET "status" = ${s}`')).toEqual(["sets"]);
  });
  it("leaves other writes and reads alone", () => {
    expect(kinds(`prisma.lead.update({ where: { status: "NEW" }, data: { score: 1, ...(a ? { intent } : {}) } })`)).toEqual([]);
    expect(kinds(`prisma.lead.findMany({ where: { status: "NEW" } })`)).toEqual([]);
    expect(kinds(`prisma.acqLead.update({ where, data: { status } })`)).toEqual([]);
    expect(kinds(`const db = { lead: { update: vi.fn() } }`)).toEqual([]);
  });
  it("an import without a call does not count as recording", () => {
    expect(records(`import { recordLeadChange } from "@/lib/crm/lead-history";`)).toBe(false);
    expect(records(`import { recordLeadChange } from "@/lib/crm/lead-history";\nawait recordLeadChange(tx, c);`)).toBe(true);
  });
});
