// ============================================================
// What makes an assignment rule usable. Pure: no database.
// ------------------------------------------------------------
// The rules screen used to save a rule with nobody to assign to (the form had
// no "assign to" field), so a rule could look active and do nothing. These
// checks run when a rule is saved; whether each person can actually receive
// leads is checked by the caller against the database.
// ============================================================

import { isLeadArea, isCustomAreaKey } from "@/lib/crm/areas";
import { isSalesTeam } from "@/lib/crm/sales-team";

export interface RuleShape {
  assignmentMethod: "DIRECT" | "ROUND_ROBIN" | "SMART";
  assignToUserId?: string | null;
  assignToTeam: string[];
  conditions: { field: string; operator: string; value: string | number | string[] }[];
}

export interface CleanRule {
  assignToUserId: string | null;
  assignToTeam: string[];
  /** Everyone the rule can hand a lead to (to check they can receive leads). */
  people: string[];
}

/**
 * A rule's saved conditions as a list. Older seed data saved the list as JSON
 * text; anything unreadable is an empty list, which matches no lead (a rule
 * that cannot be read must not catch every lead, nor stop the other rules).
 */
export function conditionsOf(saved: unknown): RuleShape["conditions"] {
  let v = saved;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? (v as RuleShape["conditions"]) : [];
}

/** The rule's people, tidied for its method, or the reason it cannot be saved. */
export function cleanRule(rule: RuleShape): { ok: true; rule: CleanRule } | { ok: false; error: string } {
  for (const c of rule.conditions) {
    const values = Array.isArray(c.value) ? c.value : [c.value];
    if (values.length === 0 || values.some((v) => String(v).trim() === "")) {
      return { ok: false, error: "Choose a value for the condition." };
    }
    if (c.field === "area" && values.some((v) => !isLeadArea(String(v)) && !isCustomAreaKey(String(v)))) {
      return { ok: false, error: "Choose the area from the list." };
    }
    if (c.field === "salesTeam" && values.some((v) => !isSalesTeam(v))) {
      return { ok: false, error: "Choose Wedding, Corporate or Social events." };
    }
  }

  const team = [...new Set(rule.assignToTeam.map((id) => id.trim()).filter(Boolean))];
  if (rule.assignmentMethod === "DIRECT") {
    const to = rule.assignToUserId?.trim();
    if (!to) return { ok: false, error: "Choose who gets these leads." };
    return { ok: true, rule: { assignToUserId: to, assignToTeam: [], people: [to] } };
  }
  if (rule.assignmentMethod === "ROUND_ROBIN") {
    if (team.length < 2) return { ok: false, error: "Choose at least two people to share these leads." };
    return { ok: true, rule: { assignToUserId: null, assignToTeam: team, people: team } };
  }
  // SMART: an empty list means "any available sales rep".
  return { ok: true, rule: { assignToUserId: null, assignToTeam: team, people: team } };
}
