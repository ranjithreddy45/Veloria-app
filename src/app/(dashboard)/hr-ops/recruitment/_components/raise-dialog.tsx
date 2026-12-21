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

const NONE = "__none__";

export function RaiseRequisitionButton({ options }: { options: RaiseOptions }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [f, setF] = React.useState({ jobOpeningId: "", band: "B" as Band, urgency: "NORMAL", complexity: "STANDARD", ownerUserId: "", reason: "", ctcBandMax: "", signingDate: "", benchRoleId: NONE });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));

  async function submit() {
    setBusy(true);
    const r = await raiseRequisition({
      jobOpeningId: f.jobOpeningId, band: f.band, urgency: f.urgency as "NORMAL" | "URGENT", complexity: f.complexity as "STANDARD" | "COMPLEX",
      ownerUserId: f.ownerUserId, reason: f.reason, ctcBandMax: f.ctcBandMax ? Number(f.ctcBandMax) : null,
      signingDate: f.signingDate ? new Date(`${f.signingDate}T00:00:00+05:30`).toISOString() : null, benchRoleId: f.benchRoleId === NONE ? null : f.benchRoleId,
    });
    setBusy(false);
    if (!r.success) { toast.error(r.error); return; }
    toast.success("Requisition raised — management has 24 hours to decide.");
    setOpen(false);
    router.push(`/hr-ops/recruitment/${r.data.id}`);
  }

  return (
    <>
      <Button size="sm" className="gap-1.5" onClick={() => setOpen(true)}><Plus className="size-4" /> Raise requisition</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Raise a requisition</DialogTitle>
            <DialogDescription>One per open position. Management approves it; the hiring deadlines start from the approval (a new venue launch counts from its signing date).</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label>Position (job opening)</Label>
              <Select value={f.jobOpeningId} onValueChange={(v) => set("jobOpeningId", v)}>
                <SelectTrigger><SelectValue placeholder={options.openings.length ? "Pick the opening" : "No opening without a requisition"} /></SelectTrigger>
                <SelectContent>{options.openings.map((o) => <SelectItem key={o.id} value={o.id}>{o.title} · {o.company}</SelectItem>)}</SelectContent>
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
              <Label>Owner (accountable for the deadlines)</Label>
              <Select value={f.ownerUserId} onValueChange={(v) => set("ownerUserId", v)}>
                <SelectTrigger><SelectValue placeholder="Pick a recruiter or HR person" /></SelectTrigger>
                <SelectContent>{options.owners.map((o) => <SelectItem key={o.userId} value={o.userId}>{o.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Business reason</Label>
              <Textarea rows={3} value={f.reason} onChange={(e) => set("reason", e.target.value)} placeholder="Why this hire is needed now" />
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
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={busy || !f.jobOpeningId || !f.ownerUserId} onClick={submit}>{busy && <Loader2 className="size-4 animate-spin" />} Raise</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
