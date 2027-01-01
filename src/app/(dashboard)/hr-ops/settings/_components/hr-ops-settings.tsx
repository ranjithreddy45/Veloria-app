"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Plus, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Face, SectionCard } from "@/components/ui/list-card";
import {
  ensureHrOpsDefaults,
  getHrOpsAdmin,
  grantHrOpsRole,
  revokeHrOpsRole,
  saveHrTaskCategory,
  saveWorkCalendar,
  setHrOpsFlag,
  setAttendanceGuardPilot,
} from "@/actions/hr-ops-admin.actions";
import { HR_OPS_ROLES, type HrOpsRole } from "@/lib/hr-ops/access";
import { HR_OPS_ROLE_DISPLAY, WEEKDAY_SHORT } from "@/lib/hr-ops/labels";
import { LOOK_CARD, LOOK_CARD_PAD, LOOK_LABEL, LOOK_ROW_NAME, LOOK_ROW_SUB, LOOK_SWITCH, LOOK_SWITCH_ITEM, LOOK_SWITCH_ON } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import { LookBanner } from "../../../people/_components/look-banner";

// Hairlines inside a card (rows, the line under a card's heading).
const RULE = "border-[color:var(--look-rule,var(--border))]";
const RULE_DIVIDE = "divide-[color:var(--look-rule,var(--border))]";

/** Module names in plain words (SIMPLE_HR_BRIEF §3). A key missing here shows the label the server sends (flags.ts). */
const FLAG_WORDS: Record<string, string> = {
  tasks: "HR tasks: give work, track it, check it, with reminders and escalations",
  outbound: "Send HR emails (production only; in-app messages are always on)",
  checklists: "Daily checks (daily, weekly and monthly) and tasks that repeat",
  eod: "Daily report, with its reminder and management's daily summary",
  recruitment: "Hiring: hiring requests, hiring deadlines, management's turn to decide, and relationship declarations",
  hire_reviews: "New-employee reviews at day 7, 15, 30, 60, 90 and 180, and the new employee's own feedback",
  scorecard: "Monthly score for HR, with disputes and explanations. Scores never decide pay or disciplinary action",
  integrity: "Things to double-check: unusual records for management to look at (duplicates, bulk changes, repeated requests for more time)",
  dashboards: "Team numbers: HR home, hiring numbers, Needs your attention and each person's view; every number opens its records",
  reports: "Reports: the eleven HR reports with CSV download, and sending them on a schedule (a title and a link only)",
  simple_home: "Simple HR home: the Today page, one To-decide list and the short menu (Today, Tasks, Hiring, Numbers). Off = the release 1 pages and menu",
  attendance_guard: "Attendance with photo and location: a live photo and an on-site location to punch in and out; away from the office needs a reason and approval; nobody approves their own attendance; corrections past the monthly limit go to Management",
};

type Data = Extract<Awaited<ReturnType<typeof getHrOpsAdmin>>, { success: true }>["data"];
const ALL = "__all__";


/** One line per role, shown under the role picker. */
const ROLE_HINT: Record<HrOpsRole, string> = {
  CEO: "Sees everything, gives tasks, approves hiring requests and decides escalations.",
  MANAGEMENT: "Gives HR tasks, raises and approves hiring requests, agrees to deadline changes.",
  HR_HEAD: "Runs HR: gives tasks to the HR team, owns the daily checks, owns hiring requests.",
  HR_EXECUTIVE: "Does HR tasks and the daily report; can own hiring requests.",
  RECRUITER: "Works hiring requests and candidates; can own hiring requests.",
  DEPARTMENT_HEAD: "Raises hiring requests for their department and approves its offers.",
  AUDITOR: "Reads HR records and reports; changes nothing.",
  VERIFIER: "Checks finished HR tasks before they count as done. Never checks their own work.",
  POSH_COMMITTEE: "Handles POSH complaints only.",
  FINANCE: "Finance: prepares payment runs and records payments. Never approves a payment; the CEO (MD) does.",
  EVENT_OPERATIONS: "Event Operations: confirms that a vendor's work was done before the vendor is paid.",
};

export function HrOpsSettings({ data }: { data: Data }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [grant, setGrant] = React.useState({ userId: "", role: "" as HrOpsRole | "", legalEntityId: ALL });
  const [newCat, setNewCat] = React.useState("");
  const [cal, setCal] = React.useState({ name: "", teamKey: "", workStart: "10:00", workEnd: "19:00", weeklyOffs: [0] as number[] });
  // Which modules the list shows. Only narrows what is on screen.
  const [show, setShow] = React.useState<"all" | "on" | "off">("all");

  async function run<T>(key: string, fn: () => Promise<{ success: true; data: T } | { success: false; error: string }>, done: string | ((d: T) => string)) {
    setBusy(key);
    const r = await fn();
    setBusy(null);
    if (!r.success) { toast.error(r.error); return false; }
    toast.success(typeof done === "function" ? done(r.data) : done);
    router.refresh();
    return true;
  }

  const needsDefaults = data.categories.length === 0 || data.calendars.length === 0 || data.checklistTemplates === 0;

  const flagsOn = data.flags.filter((f) => f.enabled).length;
  const shownFlags = data.flags.filter((f) => (show === "all" ? true : show === "on" ? f.enabled : !f.enabled));
  const showOptions = [
    { value: "all" as const, label: "All", count: data.flags.length },
    { value: "on" as const, label: "On", count: flagsOn },
    { value: "off" as const, label: "Off", count: data.flags.length - flagsOn },
  ];

  return (
    <div className="space-y-5">
      {needsDefaults && (
        <div className={`flex flex-wrap items-center justify-between gap-3 ${LOOK_CARD} ${LOOK_CARD_PAD}`}>
          <p className="min-w-0 flex-[1_1_320px] text-body">Start with the defaults: task categories, the HR calendar (10:00–19:00, Sunday off), the sales team calendar (Tuesday off) and the standard daily, weekly and monthly checks (owned by the HR Head; look them over before switching daily checks on).</p>
          <Button variant="outline" className="gap-1.5" disabled={!!busy} onClick={() => run("defaults", () => ensureHrOpsDefaults(), (d) => (d.created.length ? `Added ${d.created.length} defaults.` : "Defaults were already in place."))}>
            {busy === "defaults" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Add defaults
          </Button>
        </div>
      )}

      {/* The design's opening line: what is on, in the page's own counts. */}
      <LookBanner title={`${flagsOn} of ${data.flags.length} modules switched on`} href="/hr-ops" linkLabel="HR dashboard">
        {data.grants.length} {data.grants.length === 1 ? "role" : "roles"} granted · {data.categories.length} task {data.categories.length === 1 ? "category" : "categories"} · {data.calendars.length} working {data.calendars.length === 1 ? "calendar" : "calendars"}
      </LookBanner>

      <SectionCard
        id="hr-roles"
        title="Roles"
        description="One person can hold several roles. A role can be limited to one company. The Verifier (checker) checks finished work and is never the person who did it. Until one is named, Management checks."
        flush
      >
        <div className="grid gap-2 px-[15px] pb-4 sm:px-[22px] lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Select value={grant.userId} onValueChange={(v) => setGrant((g) => ({ ...g, userId: v }))}>
            <SelectTrigger aria-label="Person" className="w-full"><SelectValue placeholder="Who…" /></SelectTrigger>
            <SelectContent>{data.users.map((u) => <SelectItem key={u.id} value={u.id}>{u.label}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={grant.role} onValueChange={(v) => setGrant((g) => ({ ...g, role: v as HrOpsRole }))}>
            <SelectTrigger aria-label="Role" className="w-full"><SelectValue placeholder="Role…" /></SelectTrigger>
            <SelectContent>{HR_OPS_ROLES.map((r) => <SelectItem key={r} value={r}>{HR_OPS_ROLE_DISPLAY[r]}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={grant.legalEntityId} onValueChange={(v) => setGrant((g) => ({ ...g, legalEntityId: v }))}>
            <SelectTrigger aria-label="Company" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All companies</SelectItem>
              {data.entities.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button disabled={!!busy || !grant.userId || !grant.role} className="gap-1.5" onClick={() => grant.role && run("grant", () => grantHrOpsRole({ userId: grant.userId, role: grant.role as HrOpsRole, legalEntityId: grant.legalEntityId === ALL ? null : grant.legalEntityId }), "Role granted.")}>
            {busy === "grant" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Grant
          </Button>
          {grant.role && <p className="text-detail text-muted-foreground lg:col-span-4">{ROLE_HINT[grant.role as HrOpsRole]}</p>}
        </div>
        {data.grants.length === 0 ? (
          <p className={`border-t ${RULE} px-[15px] py-4 text-detail text-muted-foreground sm:px-[22px]`}>Nobody holds an HR role yet. Until a Verifier (checker) is named, Management checks finished tasks.</p>
        ) : (
          <Table>
            <TableHeader><TableRow><TableHead>Person</TableHead><TableHead>Role</TableHead><TableHead>Scope</TableHead><TableHead className="w-[60px]"><span className="sr-only">Remove</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {data.grants.map((g) => (
                <TableRow key={g.id}>
                  <TableCell><RowTitle lead={<Face name={g.user} />}>{g.user}</RowTitle></TableCell>
                  <TableCell>{HR_OPS_ROLE_DISPLAY[g.role]}</TableCell>
                  <TableCell>{g.scope}</TableCell>
                  <TableCell className="text-right">
                    <Button size="icon" variant="ghost" aria-label={`Remove ${HR_OPS_ROLE_DISPLAY[g.role]} from ${g.user}`} disabled={!!busy} onClick={() => run(`revoke-${g.id}`, () => revokeHrOpsRole(g.id), "Role removed.")}>
                      <X className="size-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>

      <div className="grid items-start gap-5 xl:grid-cols-2">
        <SectionCard
          title="Modules"
          description="Everything starts switched off. Turn a module on when people are ready to use it."
          action={
            <div role="group" aria-label="Show modules" className={LOOK_SWITCH}>
              {showOptions.map((o) => (
                <button key={o.value} type="button" aria-pressed={show === o.value} onClick={() => setShow(o.value)} className={cn(LOOK_SWITCH_ITEM, show === o.value && LOOK_SWITCH_ON)}>
                  {o.label} <span className="tabular-nums opacity-70">{o.count}</span>
                </button>
              ))}
            </div>
          }
          flush
        >
          <div className={`divide-y ${RULE_DIVIDE} border-t ${RULE}`}>
            {shownFlags.map((f) => (
              <div key={f.key} className="flex items-center justify-between gap-4 px-[15px] py-3 sm:px-[22px]">
                <Label htmlFor={`flag-${f.key}`} className="text-[13px] font-normal leading-[1.45]">{FLAG_WORDS[f.key] ?? f.label}</Label>
                <Switch id={`flag-${f.key}`} checked={f.enabled} disabled={!!busy} onCheckedChange={(v) => run(`flag-${f.key}`, () => setHrOpsFlag(f.key, v), v ? "Switched on." : "Switched off.")} />
              </div>
            ))}
            {shownFlags.length === 0 && <p className="px-[15px] py-4 text-detail text-muted-foreground sm:px-[22px]">{show === "on" ? "No module is switched on." : "No module is switched off."}</p>}
          </div>
        </SectionCard>

        <div className="min-w-0 space-y-5">
          <GuardPilotCard data={data} busy={busy} run={run} />

          <SectionCard
            title="Task categories"
            description={<>&ldquo;Checks itself&rdquo; marks a finished task done without a checker. Use it only for low-risk work. &ldquo;Proof&rdquo; means a file must be attached before it can be sent for checking.</>}
            flush
          >
            <div className={`divide-y ${RULE_DIVIDE} border-t ${RULE}`}>
              {data.categories.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-[15px] py-3 sm:px-[22px]">
                  <span className={`text-[13.7px] font-[620] ${c.isActive ? "" : "text-muted-foreground line-through"}`}>{c.name}</span>
                  <div className="flex flex-wrap items-center gap-4 text-detail">
                    {(["autoVerify", "evidenceRequired", "isActive"] as const).map((k) => (
                      <label key={k} className="flex min-h-10 items-center gap-1.5">
                        <Switch checked={c[k]} disabled={!!busy} onCheckedChange={(v) => run(`cat-${c.id}`, () => saveHrTaskCategory({ id: c.id, name: c.name, autoVerify: c.autoVerify, evidenceRequired: c.evidenceRequired, isActive: c.isActive, [k]: v }), "Saved.")} />
                        {k === "autoVerify" ? "Checks itself" : k === "evidenceRequired" ? "Proof" : "Active"}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              <div className="flex gap-2 px-[15px] py-4 sm:px-[22px]">
                <Input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="New category" maxLength={80} aria-label="New category name" />
                <Button variant="outline" disabled={!!busy || newCat.trim().length < 2} onClick={async () => { if (await run("cat-new", () => saveHrTaskCategory({ name: newCat, autoVerify: false, evidenceRequired: false, isActive: true }), "Category added.")) setNewCat(""); }}>Add</Button>
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title="Working calendars"
            description="Reminders and escalations count working time only. Holidays come from the leave holiday list."
            flush
          >
            <div className={`divide-y ${RULE_DIVIDE} border-t ${RULE}`}>
              {data.calendars.map((c) => (
                <div key={c.id} className="px-[15px] py-3 sm:px-[22px]">
                  <div className={LOOK_ROW_NAME}>{c.name}{c.isDefault ? " (default)" : ""}</div>
                  <div className={LOOK_ROW_SUB}>
                    {c.workStart}–{c.workEnd} · off: {c.weeklyOffs.length ? c.weeklyOffs.map((d) => WEEKDAY_SHORT[d]).join(", ") : "none"} · {c.company} · {c.members} people
                  </div>
                </div>
              ))}
              <div className="space-y-3 px-[15px] py-4 sm:px-[22px]">
                <p className={LOOK_LABEL}>Add a calendar</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Input value={cal.name} onChange={(e) => setCal((x) => ({ ...x, name: e.target.value }))} placeholder="Name" aria-label="Calendar name" />
                  <Input value={cal.teamKey} onChange={(e) => setCal((x) => ({ ...x, teamKey: e.target.value.toUpperCase() }))} placeholder="Team key" aria-label="Team key" />
                  <Input type="time" value={cal.workStart} onChange={(e) => setCal((x) => ({ ...x, workStart: e.target.value }))} aria-label="Starts" />
                  <Input type="time" value={cal.workEnd} onChange={(e) => setCal((x) => ({ ...x, workEnd: e.target.value }))} aria-label="Ends" />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAY_SHORT.map((d, i) => {
                    const on = cal.weeklyOffs.includes(i);
                    return (
                      <button key={d} type="button" aria-pressed={on} onClick={() => setCal((x) => ({ ...x, weeklyOffs: on ? x.weeklyOffs.filter((w) => w !== i) : [...x.weeklyOffs, i] }))}
                        className={`inline-flex min-h-10 items-center rounded-[9px] border px-3 text-detail ${on ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border text-muted-foreground hover:border-primary hover:text-primary"}`}>
                        {d}{on ? " off" : ""}
                      </button>
                    );
                  })}
                </div>
                <Button variant="outline" disabled={!!busy || cal.name.trim().length < 2} onClick={async () => {
                  if (await run("cal", () => saveWorkCalendar({ name: cal.name, teamKey: cal.teamKey || null, workStart: cal.workStart, workEnd: cal.workEnd, weeklyOffs: cal.weeklyOffs }), "Calendar added.")) setCal({ name: "", teamKey: "", workStart: "10:00", workEnd: "19:00", weeklyOffs: [0] });
                }}>Add calendar</Button>
              </div>
            </div>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

/** Who the photo + location punch applies to while it is tried. The who-decides
 *  rules apply to everyone as soon as the switch is on. */
function GuardPilotCard({ data, busy, run }: {
  data: Data; busy: string | null;
  run: <T>(key: string, fn: () => Promise<{ success: true; data: T } | { success: false; error: string }>, done: string | ((d: T) => string)) => Promise<boolean>;
}) {
  const [picked, setPicked] = React.useState<string[]>(data.guardPilot);
  const [q, setQ] = React.useState("");
  const on = data.flags.find((f) => f.key === "attendance_guard")?.enabled === true;
  const changed = picked.length !== data.guardPilot.length || picked.some((id) => !data.guardPilot.includes(id));
  const shown = data.staff.filter((e) => !q || e.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <SectionCard
      title="Attendance with photo and location"
      description={<>
        {on ? "On. " : "Off: switch it on under Modules. "}
        Pick people to try the photo and location punch first. Nobody picked = everyone.
        Nobody approving their own attendance and the monthly correction limit apply to everyone once it is on.
      </>}
      bodyClassName="space-y-3"
    >
        <Input placeholder="Find a person…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a person" />
        <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border p-2">
          {shown.map((e) => (
            <label key={e.id} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-body hover:bg-muted/60">
              <Checkbox
                checked={picked.includes(e.id)}
                onCheckedChange={(v) => setPicked((p) => (v ? [...p, e.id] : p.filter((x) => x !== e.id)))}
              />
              {e.label}
            </label>
          ))}
          {shown.length === 0 && <p className="px-2 py-1.5 text-body text-muted-foreground">Nobody matches.</p>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-detail text-muted-foreground">{picked.length ? `${picked.length} picked` : "Everyone"}</span>
          <div className="flex gap-2">
            {picked.length > 0 && <Button variant="outline" size="sm" disabled={!!busy} onClick={() => setPicked([])}>Clear (everyone)</Button>}
            <Button variant="outline" size="sm" disabled={!!busy || !changed} className="gap-1.5" onClick={() => run("pilot", () => setAttendanceGuardPilot(picked), (d) => (d.count ? `Saved: ${d.count} people.` : "Saved: everyone."))}>
              {busy === "pilot" && <Loader2 className="size-4 animate-spin" />} Save
            </Button>
          </div>
        </div>
    </SectionCard>
  );
}
