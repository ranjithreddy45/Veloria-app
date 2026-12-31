"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { raiseRequisition, type RaiseOptions } from "@/actions/hr-ops-recruitment.actions";
import { BAND_LABEL, BANDS, type Band } from "@/lib/hr-ops/recruitment";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";

const NONE = "__none__";
type Mode = "request" | "opening";

// Two ways in: a hiring request (role, department, company, headcount — the
// server makes the ATS opening, on hold until HR publishes it), or an ATS
// opening that already exists. Department Heads see only their own department.
export function RaiseRequisitionButton({ options }: { options: RaiseOptions }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [mode, setMode] = React.useState<Mode>("request");
  const [f, setF] = React.useState({
    jobOpeningId: "", role: "",
    departmentId: options.departments.length === 1 ? options.departments[0].id : "",
    legalEntityId: options.companies.length === 1 ? options.companies[0].id : "",
    positions: "1", city: "",
    band: "B" as Band, urgency: "NORMAL", complexity: "STANDARD", ownerUserId: "", reason: "", ctcBandMax: "", signingDate: "", benchRoleId: NONE,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const company = mode === "opening" ? options.openings.find((o) => o.id === f.jobOpeningId)?.legalEntityId ?? null : f.legalEntityId || null;
  // Owners who hold a recruiting role for the chosen company (the server checks the same).
  const owners = options.owners.filter((o) => !company || o.companyIds === null || o.companyIds.includes(company));
  // The owner may stay blank: the server picks the only recruiter, or the person raising it when HR has nobody named yet.
  const missing = (mode === "opening"
    ? [!f.jobOpeningId && "the job opening"]
    : [f.role.trim().length < 2 && "the role", !f.legalEntityId && "the company", !f.departmentId && "the department"]
  ).concat([owners.length > 1 && !f.ownerUserId && "the owner", f.reason.trim().length < 10 && "the business reason (10+ characters)"])
    .filter(Boolean) as string[];
  const ready = missing.length === 0;

  async function submit() {
    setBusy(true);
    const common = {
      band: f.band, urgency: f.urgency as "NORMAL" | "URGENT", complexity: f.complexity as "STANDARD" | "COMPLEX",
      ownerUserId: f.ownerUserId || null, reason: f.reason, ctcBandMax: f.ctcBandMax ? Number(f.ctcBandMax) : null,
      signingDate: f.signingDate ? new Date(`${f.signingDate}T00:00:00+05:30`).toISOString() : null, benchRoleId: f.benchRoleId === NONE ? null : f.benchRoleId,
    };
    const r = await raiseRequisition(
      mode === "opening"
        ? { ...common, jobOpeningId: f.jobOpeningId, departmentId: f.departmentId || null }
        : { ...common, jobOpeningId: null, role: f.role, departmentId: f.departmentId, legalEntityId: f.legalEntityId, positions: Number(f.positions), city: f.city || null },
    );
    setBusy(false);
    if (!r.success) { toast.error(r.error); return; }
    toast.success("Raised — management has 24 hours to decide. You'll get a notification.");
    setOpen(false);
    router.push(`/hr-ops/recruitment/${r.data.id}`);
  }

  return (
    <>
      <button type="button" className={LOOK_BUTTON_MAIN} onClick={() => setOpen(true)}><Plus className="size-4" strokeWidth={2.4} aria-hidden /> Raise hiring request</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Raise a hiring request</DialogTitle>
            <DialogDescription>One per position. Management approves it; the hiring deadlines start from the approval (a new venue launch counts from its signing date).</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            {options.openings.length > 0 && (
              <div className="grid gap-1.5">
                <Label>Job opening</Label>
                <Select value={mode} onValueChange={(v) => setMode(v as Mode)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="request">No opening yet — HR makes it after approval</SelectItem>
                    <SelectItem value="opening">Use an opening already in the ATS</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            {mode === "opening" ? (
              <div className="grid gap-1.5">
                <Label>Position (job opening)</Label>
                <Select value={f.jobOpeningId} onValueChange={(v) => set("jobOpeningId", v)}>
                  <SelectTrigger><SelectValue placeholder="Pick the opening" /></SelectTrigger>
                  <SelectContent>{options.openings.map((o) => <SelectItem key={o.id} value={o.id}>{o.title} · {o.company}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            ) : (
              <>
                <div className="grid gap-1.5">
                  <Label>Role</Label>
                  <Input value={f.role} maxLength={120} onChange={(e) => set("role", e.target.value)} placeholder="For example: Banquet captain" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1.5">
                    <Label>Company</Label>
                    <Select value={f.legalEntityId} onValueChange={(v) => set("legalEntityId", v)}>
                      <SelectTrigger><SelectValue placeholder="Pick the company" /></SelectTrigger>
                      <SelectContent>{options.companies.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label>People needed</Label>
                    <Input type="number" min={1} max={options.maxPositions} value={f.positions} onChange={(e) => set("positions", e.target.value.replace(/[^\d]/g, ""))} />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label>City (optional)</Label>
                  <Input value={f.city} maxLength={100} onChange={(e) => set("city", e.target.value)} placeholder="Where the person will work" />
                </div>
              </>
            )}
            <div className="grid gap-1.5">
              <Label>Department{mode === "opening" ? " (optional — taken from the opening if left blank)" : ""}</Label>
              <Select value={f.departmentId || NONE} onValueChange={(v) => set("departmentId", v === NONE ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="Pick the department" /></SelectTrigger>
                <SelectContent>
                  {mode === "opening" && <SelectItem value={NONE}>From the opening</SelectItem>}
                  {mode === "request" && !f.departmentId && <SelectItem value={NONE} disabled>Pick the department</SelectItem>}
                  {options.departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="grid gap-1.5">
                <Label>Band</Label>
                <Select value={f.band} onValueChange={(v) => set("band", v as Band)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{BANDS.map((b) => <SelectItem key={b} value={b}>{BAND_LABEL[b]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>Urgency</Label>
                <Select value={f.urgency} onValueChange={(v) => set("urgency", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="NORMAL">Normal</SelectItem><SelectItem value="URGENT">Urgent</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>Complexity</Label>
                <Select value={f.complexity} onValueChange={(v) => set("complexity", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="STANDARD">Standard</SelectItem><SelectItem value="COMPLEX">Complex</SelectItem></SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label>Owner (the HR person accountable for the deadlines)</Label>
              {owners.length === 0 ? (
                <p className="rounded-lg border border-dashed px-3 py-2 text-detail text-muted-foreground">
                  You — nobody in HR is named for hiring at this company yet. Name them in HR settings → Roles, then hand this over with &ldquo;Change owner&rdquo;.
                </p>
              ) : (
                <Select value={f.ownerUserId || (owners.length === 1 ? owners[0].userId : "")} onValueChange={(v) => set("ownerUserId", v)}>
                  <SelectTrigger><SelectValue placeholder="Pick a recruiter or HR person" /></SelectTrigger>
                  <SelectContent>{owners.map((o) => <SelectItem key={o.userId} value={o.userId}>{o.name}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </div>
            <div className="grid gap-1.5">
              <Label>Business reason</Label>
              <Textarea rows={3} value={f.reason} onChange={(e) => set("reason", e.target.value)} placeholder="Why this hire is needed now (at least 10 characters)" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1.5">
                <Label>Band top (annual CTC)</Label>
                <Input inputMode="numeric" value={f.ctcBandMax} onChange={(e) => set("ctcBandMax", e.target.value.replace(/[^\d.]/g, ""))} placeholder="Offers above need management" />
              </div>
              {f.band === "LAUNCH" && (
                <div className="grid gap-1.5">
                  <Label>Venue signing date</Label>
                  <Input type="date" value={f.signingDate} onChange={(e) => set("signingDate", e.target.value)} />
                </div>
              )}
            </div>
            {f.band === "LAUNCH" && (
              <div className="grid gap-1.5">
                <Label>Shortlist from the bench</Label>
                <Select value={f.benchRoleId} onValueChange={(v) => set("benchRoleId", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Pick the bench role</SelectItem>
                    {options.benchRoles.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          {!ready && (f.role || f.jobOpeningId || f.reason) && <p className="text-detail text-muted-foreground">Still needed: {missing.join(", ")}.</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={busy || !ready} onClick={submit}>{busy && <Loader2 className="size-4 animate-spin" />} Raise</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
