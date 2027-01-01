"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/shared/status-pill";
import { addToBench, getBench, removeFromBench, saveBenchRole } from "@/actions/hr-ops-recruitment.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { LOOK_CARD } from "@/lib/ui/workspace-look";

type Data = Extract<Awaited<ReturnType<typeof getBench>>, { success: true }>["data"];
const ALL = "__all__";

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, done: string) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.success) { toast.error(r.error ?? "Not saved."); return false; }
    toast.success(done);
    router.refresh();
    return true;
  };
  return { busy, run };
}

function NewRole({ companies, canAll }: { companies: Data["companies"]; canAll: boolean }) {
  const { busy, run } = useRun();
  const [name, setName] = React.useState("");
  const [company, setCompany] = React.useState(canAll ? ALL : companies[0]?.id ?? ALL);
  const [target, setTarget] = React.useState("3");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Input className="w-56" placeholder="Repeat role (e.g. Banquet captain)" value={name} onChange={(e) => setName(e.target.value)} />
      <Select value={company} onValueChange={setCompany}>
        <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
        <SelectContent>{canAll && <SelectItem value={ALL}>All companies</SelectItem>}{companies.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
      </Select>
      <Input className="w-20" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/\D/g, ""))} aria-label="Bench target" />
      <Button size="sm" disabled={busy || name.trim().length < 2} onClick={async () => { if (await run(() => saveBenchRole({ name, legalEntityId: company === ALL ? null : company, target: Number(target), active: true }), "Bench role added.")) setName(""); }}>Add role</Button>
    </div>
  );
}

function RoleCard({ role, candidates, canWork, canManage }: { role: Data["roles"][number]; candidates: Data["candidates"]; canWork: boolean; canManage: boolean }) {
  const { busy, run } = useRun();
  const [cand, setCand] = React.useState("");
  const [note, setNote] = React.useState("");
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-copy">
          {role.name}
          <StatusPill label={`${role.entries.length} / ${role.target}`} hue={role.ready ? "emerald" : "amber"} size="xs" />
          {!role.active && <StatusPill label="Inactive" hue="slate" size="xs" />}
          <span className="text-meta font-normal text-muted-foreground">{role.company}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-body">
        {!role.entries.length && <p className="text-muted-foreground">Nobody pre-screened yet.</p>}
        {role.entries.map((e) => (
          <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
            <div>
              <Link className="font-medium hover:underline" href={`/recruitment/candidates/${e.candidateId}`}>{e.candidate}</Link>
              <div className="text-meta text-muted-foreground">Pre-screened by {e.by} {fmtIst(e.at)}{e.note ? ` · ${e.note}` : ""}</div>
            </div>
            {canWork && <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
              const reason = window.prompt("Why remove this person from the bench?") ?? "";
              if (reason.trim()) void run(() => removeFromBench({ entryId: e.id, reason }), "Removed from the bench.");
            }}>Remove</Button>}
          </div>
        ))}
        {canWork && role.active && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Select value={cand} onValueChange={setCand}>
              <SelectTrigger className="w-56"><SelectValue placeholder="Add a pre-screened candidate" /></SelectTrigger>
              <SelectContent>{candidates.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
            <Input className="min-w-[160px] flex-1" placeholder="Screening note" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button size="sm" disabled={busy || !cand} onClick={async () => { if (await run(() => addToBench({ roleId: role.id, candidateId: cand, note }), "Added to the bench.")) { setCand(""); setNote(""); } }}>Add</Button>
          </div>
        )}
        {canManage && (
          <div className="pt-1">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => saveBenchRole({ id: role.id, name: role.name, target: role.target, active: !role.active }), role.active ? "Role switched off." : "Role switched on.")}>{role.active ? "Switch off role" : "Switch on role"}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function BenchBoard({ data }: { data: Data }) {
  return (
    <div className="space-y-4">
      {data.canManageRoles && (data.canManageAll || data.companies.length > 0) && <NewRole companies={data.companies} canAll={data.canManageAll} />}
      {!data.roles.length && <p className={`p-6 text-body text-muted-foreground ${LOOK_CARD}`}>No bench roles yet. Add the roles you hire for again and again; a new venue launch shortlists from them.</p>}
      <div className="grid gap-4 xl:grid-cols-2">
        {data.roles.map((r) => <RoleCard key={r.id} role={r} candidates={data.candidates} canWork={data.canWork} canManage={data.canManageRoles} />)}
      </div>
    </div>
  );
}
