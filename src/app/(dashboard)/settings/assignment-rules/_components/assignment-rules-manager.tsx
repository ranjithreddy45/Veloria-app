"use client";

import * as React from "react";
import { LEAD_AREAS, areaLabel } from "@/lib/crm/areas";
import { SALES_TEAMS, salesTeamLabel } from "@/lib/crm/sales-team";
import { conditionsOf } from "@/lib/assignment/rule-check";
import { getAssignableUsers } from "@/actions/lead.actions";
import { Checkbox } from "@/components/ui/checkbox";
import { useCustomLeadAreas } from "@/components/crm/lead-area-select";
import {
  PlusIcon,
  TrashIcon,
  SlidersHorizontalIcon,
  Loader2Icon,
  ShieldCheckIcon,
  UsersIcon,
  ArrowRightIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  getAssignmentRules,
  createAssignmentRule,
  deleteAssignmentRule,
  toggleAssignmentRule,
  type AssignmentRuleData,
} from "@/actions/assignment-rule.actions";
import { Badge } from "@/components/ui/badge";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { Switch } from "@/components/ui/switch";
import { LOOK_ROW_NAME } from "@/lib/ui/workspace-look";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

// ============================================================
// Condition → plain English
// ============================================================

const OPERATOR_LABEL: Record<string, string> = {
  equals: "is",
  contains: "contains",
  in: "is one of",
  notIn: "is not one of",
  gt: "is over",
  lt: "is under",
  gte: "is at least",
  lte: "is at most",
};

const FIELD_LABEL: Record<string, string> = {
  salesTeam: "Lead type",
  eventType: "Event type",
};

/** One condition value as a person reads it (area and lead-type keys become names). */
function valueLabel(field: string, value: unknown): string {
  if (field === "area") return areaLabel(String(value)) ?? String(value);
  if (field === "salesTeam") return salesTeamLabel(String(value));
  return String(value);
}

/** "A", "A and B", "A, B and C". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** camelCase / snake_case field key → "Title Case" label. */
function humanizeField(field: string): string {
  if (FIELD_LABEL[field]) return FIELD_LABEL[field];
  return field
    .replace(/[_.]/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

// ============================================================
// Component
// ============================================================

export function AssignmentRulesManager() {
  const customAreas = useCustomLeadAreas();
  const [rules, setRules] = React.useState<AssignmentRuleData[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  // Form state
  const [formName, setFormName] = React.useState("");
  const [formPriority, setFormPriority] = React.useState(0);
  const [formMethod, setFormMethod] = React.useState<"DIRECT" | "ROUND_ROBIN" | "SMART">("DIRECT");
  const [formConditionField, setFormConditionField] = React.useState("source");
  const [formConditionOperator, setFormConditionOperator] = React.useState("equals");
  const [formConditionValue, setFormConditionValue] = React.useState("");
  // Areas are ticked (one rule can cover several), and so are the people.
  const [formAreas, setFormAreas] = React.useState<string[]>([]);
  const [formAssignee, setFormAssignee] = React.useState("");
  const [formTeam, setFormTeam] = React.useState<string[]>([]);
  const [people, setPeople] = React.useState<{ id: string; name: string | null; role: string }[]>([]);

  React.useEffect(() => {
    getAssignableUsers().then((r) => {
      if (r.success) setPeople(r.data);
    });
  }, []);

  const conditionReady = formConditionField === "area" ? formAreas.length > 0 : formConditionValue.trim() !== "";
  const peopleReady =
    formMethod === "DIRECT" ? formAssignee !== "" : formMethod === "ROUND_ROBIN" ? formTeam.length >= 2 : true;
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const fetchRules = React.useCallback(async () => {
    const result = await getAssignmentRules();
    if (result.success) setRules(result.data);
    setLoading(false);
  }, []);

  React.useEffect(() => {
    fetchRules();
  }, [fetchRules]);

  async function handleCreate() {
    if (!formName.trim() || !conditionReady || !peopleReady) return;
    setSaving(true);

    const exact = formConditionField === "area" || formConditionField === "salesTeam";
    const result = await createAssignmentRule({
      name: formName.trim(),
      priority: formPriority,
      assignmentMethod: formMethod,
      assignToUserId: formMethod === "DIRECT" ? formAssignee : null,
      assignToTeam: formMethod === "DIRECT" ? [] : formTeam,
      conditions: [
        formConditionField === "area"
          ? // An area is an exact key: "contains" would let South match South-East.
            formAreas.length === 1
            ? { field: "area", operator: "equals" as const, value: formAreas[0] }
            : { field: "area", operator: "in" as const, value: formAreas }
          : {
              field: formConditionField,
              operator: (exact ? "equals" : formConditionOperator) as "equals" | "contains" | "in" | "gt" | "lt" | "gte" | "lte" | "notIn",
              value: !exact && formConditionValue.includes(",")
                ? formConditionValue.split(",").map((v) => v.trim())
                : formConditionValue.trim(),
            },
      ],
    });

    if (result.success) {
      toast.success("Rule created");
      setDialogOpen(false);
      resetForm();
      fetchRules();
    } else {
      toast.error(result.error);
    }
    setSaving(false);
  }

  async function handleDelete(id: string) {
    const result = await deleteAssignmentRule(id);
    if (result.success) {
      toast.success("Rule deleted");
      fetchRules();
    } else {
      toast.error(result.error);
    }
  }

  async function handleToggle(id: string, isActive: boolean) {
    const result = await toggleAssignmentRule(id, !isActive);
    if (result.success) {
      toast.success(isActive ? "Rule disabled" : "Rule enabled");
      fetchRules();
    } else {
      toast.error(result.error);
    }
  }

  function resetForm() {
    setFormName("");
    setFormPriority(0);
    setFormMethod("DIRECT");
    setFormConditionField("source");
    setFormConditionOperator("equals");
    setFormConditionValue("");
    setFormAreas([]);
    setFormAssignee("");
    setFormTeam([]);
  }

  if (loading) {
    return (
      <SectionCard>
        <div className="space-y-3" role="status" aria-label="Loading rules">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      </SectionCard>
    );
  }

  return (
    <>
      <SectionCard
        title="Assignment Rules"
        description={
          <>
            <span className="numeric font-medium text-foreground">{rules.length}</span> rule
            {rules.length !== 1 ? "s" : ""} configured · the lowest priority number is checked first, and the
            first match wins
          </>
        }
        action={
          <Button onClick={() => setDialogOpen(true)} className="max-sm:w-full">
            <PlusIcon className="mr-2 size-4" />
            Add rule
          </Button>
        }
        flush
      >
        {rules.length === 0 ? (
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            <EmptyState
              icon={<ShieldCheckIcon />}
              title="No assignment rules yet"
              description="New leads currently sit unassigned until someone claims them. Add a rule to send each one to the right rep the moment it arrives."
              action={
                <Button variant="outline" onClick={() => setDialogOpen(true)}>
                  <PlusIcon className="mr-2 size-4" />
                  Create first rule
                </Button>
              }
            />
          </div>
        ) : (
          <ul className="border-t border-[color:var(--look-rule,var(--border))]">
            {rules.map((rule) => {
              const conditions = conditionsOf(rule.conditions);
              return (
                <li
                  key={rule.id}
                  className="flex items-start gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 first:border-t-0 sm:px-[22px]"
                >
                  <IconTile tone="purple" className={cn("max-sm:hidden", !rule.isActive && "opacity-65")}>
                    <SlidersHorizontalIcon />
                  </IconTile>
                  <div className={cn("min-w-0 flex-1", !rule.isActive && "opacity-65")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className={cn(LOOK_ROW_NAME, "min-w-0 break-words")}>{rule.name}</h3>
                      <Badge variant={rule.isActive ? "teal" : "grey"} dot>
                        {rule.isActive ? "Active" : "Disabled"}
                      </Badge>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px]">
                      <span className="text-muted-foreground">When</span>
                      {conditions.map((c, i) => (
                        <React.Fragment key={`${rule.id}-cond-${i}`}>
                          {i > 0 && (
                            <span className="text-muted-foreground">and</span>
                          )}
                          <span className="rounded-md bg-muted px-1.5 py-0.5 text-[12.5px]">
                            <span className="font-medium text-foreground">
                              {humanizeField(c.field)}
                            </span>{" "}
                            <span className="text-muted-foreground">
                              {OPERATOR_LABEL[c.operator] ?? c.operator}
                            </span>{" "}
                            <span className="numeric font-medium text-foreground">
                              {(Array.isArray(c.value) ? c.value : [c.value])
                                .map((v) => valueLabel(c.field, v))
                                .join(", ")}
                            </span>
                          </span>
                        </React.Fragment>
                      ))}
                      <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-muted px-1.5 py-0.5 text-[12.5px] font-medium">
                        <UsersIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        {rule.assignmentMethod === "DIRECT"
                          ? rule.assignToUser
                            ? `Assign to ${rule.assignToUser.name || "User"}`
                            : "Nobody chosen (this rule does nothing)"
                          : rule.assignmentMethod === "SMART"
                            ? "Smart routing"
                            : rule.assignToTeam.length === 0
                              ? "Nobody chosen (this rule does nothing)"
                              : `Shared equally between ${joinNames(
                                  (rule.assignToTeamUsers ?? []).map((u) => u.name || "User")
                                )}`}
                      </span>
                    </div>

                    <div className="mt-2 text-[12px] font-semibold text-muted-foreground">
                      Priority{" "}
                      <span className="numeric font-medium text-foreground">
                        {rule.priority}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <label className="flex min-h-10 min-w-10 cursor-pointer items-center justify-center px-1" title={rule.isActive ? "Disable" : "Enable"}>
                      <Switch
                        checked={rule.isActive}
                        onCheckedChange={() => handleToggle(rule.id, rule.isActive)}
                        aria-label={`${rule.name}: ${rule.isActive ? "on, switch off" : "off, switch on"}`}
                      />
                    </label>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="max-sm:h-10 max-sm:min-w-10"
                          title="Delete rule"
                          aria-label={`Delete ${rule.name}`}
                        >
                          <TrashIcon className="size-4 text-destructive" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Delete rule</AlertDialogTitle>
                          <AlertDialogDescription>
                            Delete &quot;{rule.name}&quot;? This cannot be undone.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => handleDelete(rule.id)}
                            className="bg-destructive text-white hover:bg-destructive/90"
                          >
                            Delete
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      {/* Create Rule Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create assignment rule</DialogTitle>
            <DialogDescription>
              When a new lead matches the conditions, it will be automatically
              assigned.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Rule name</Label>
              <Input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g., Assign website leads to John"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Priority</Label>
                <Input
                  type="number"
                  min={0}
                  value={formPriority}
                  onChange={(e) => setFormPriority(Number(e.target.value))}
                />
              </div>
              <div className="space-y-2">
                <Label>Method</Label>
                <Select value={formMethod} onValueChange={(v) => setFormMethod(v as "DIRECT" | "ROUND_ROBIN" | "SMART")}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DIRECT">Direct Assign</SelectItem>
                    <SelectItem value="ROUND_ROBIN">Round Robin</SelectItem>
                    <SelectItem value="SMART">Smart (auto)</SelectItem>
                  </SelectContent>
                </Select>
                {formMethod === "SMART" && (
                  <p className="text-xs text-muted-foreground">
                    Routes to the available, lightest-loaded, best-matched rep.
                  </p>
                )}
              </div>
            </div>
            <div className="space-y-2">
              <Label>Condition</Label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Select
                  value={formConditionField}
                  onValueChange={(v) => {
                    setFormConditionField(v);
                    if (v === "area" || v === "salesTeam") {
                      setFormConditionOperator("equals");
                      setFormConditionValue("");
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="source">Source</SelectItem>
                    <SelectItem value="eventType">Event Type</SelectItem>
                    <SelectItem value="status">Status</SelectItem>
                    <SelectItem value="score">Score</SelectItem>
                    <SelectItem value="area">Area</SelectItem>
                    <SelectItem value="salesTeam">Lead type</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={formConditionField === "area" || formConditionField === "salesTeam" ? "equals" : formConditionOperator}
                  onValueChange={setFormConditionOperator}
                  disabled={formConditionField === "area" || formConditionField === "salesTeam"}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="equals">Equals</SelectItem>
                    <SelectItem value="contains">Contains</SelectItem>
                    <SelectItem value="in">In (comma-sep)</SelectItem>
                    <SelectItem value="gt">Greater than</SelectItem>
                    <SelectItem value="lt">Less than</SelectItem>
                  </SelectContent>
                </Select>
                {formConditionField === "area" ? (
                  <p className="self-center text-detail text-muted-foreground">
                    {formAreas.length === 0 ? "Tick the areas below" : `${formAreas.length} chosen`}
                  </p>
                ) : formConditionField === "salesTeam" ? (
                  <Select value={formConditionValue} onValueChange={setFormConditionValue}>
                    <SelectTrigger aria-label="Lead type">
                      <SelectValue placeholder="Choose a type" />
                    </SelectTrigger>
                    <SelectContent>
                      {SALES_TEAMS.map((t) => (
                        <SelectItem key={t.key} value={t.key}>
                          {t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={formConditionValue}
                    onChange={(e) => setFormConditionValue(e.target.value)}
                    placeholder="Value"
                  />
                )}
              </div>
              {formConditionField === "area" && (
                // Area keys aren't typeable: tick them. Several areas in one
                // rule all go to the same person.
                <div className="grid max-h-44 grid-cols-2 gap-x-4 gap-y-1.5 overflow-y-auto rounded-lg border p-3 sm:grid-cols-3">
                  {[...LEAD_AREAS.map((a) => a.key), ...customAreas].map((k) => (
                    <label key={k} className="flex items-center gap-2 text-detail">
                      <Checkbox
                        checked={formAreas.includes(k)}
                        onCheckedChange={() => setFormAreas((cur) => toggle(cur, k))}
                      />
                      {areaLabel(k)}
                    </label>
                  ))}
                </div>
              )}
              {formConditionField === "salesTeam" && (
                <p className="text-detail text-muted-foreground">
                  A lead&apos;s type comes from its event type or its ad campaign. A lead with neither has no type
                  yet and is not matched.
                </p>
              )}
            </div>
            {formMethod === "DIRECT" ? (
              <div className="space-y-2">
                <Label>Assign to</Label>
                <Select value={formAssignee} onValueChange={setFormAssignee}>
                  <SelectTrigger aria-label="Assign to">
                    <SelectValue placeholder="Choose a person" />
                  </SelectTrigger>
                  <SelectContent>
                    {people.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name || "Unnamed"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="space-y-2">
                <Label>{formMethod === "ROUND_ROBIN" ? "Share equally between" : "Choose from (leave empty for any sales rep)"}</Label>
                <div className="grid max-h-44 grid-cols-1 gap-y-1.5 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
                  {people.map((u) => (
                    <label key={u.id} className="flex items-center gap-2 text-detail">
                      <Checkbox
                        checked={formTeam.includes(u.id)}
                        onCheckedChange={() => setFormTeam((cur) => toggle(cur, u.id))}
                      />
                      {u.name || "Unnamed"}
                    </label>
                  ))}
                </div>
                {formMethod === "ROUND_ROBIN" && (
                  <p className="text-detail text-muted-foreground">
                    Leads go to each person in turn. Tick at least two.
                  </p>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreate} disabled={!formName.trim() || !conditionReady || !peopleReady || saving}>
              {saving && <Loader2Icon className="mr-2 size-4 animate-spin" />}
              Create Rule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
