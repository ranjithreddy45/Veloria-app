"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addReviewCorrection, submitHireReview, submitNewHireFeedback, type ReviewDetail } from "@/actions/hr-ops-reviews.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { OVERALL_LABEL, PROBATION_LABEL, type FormField } from "@/lib/hr-ops/quality-of-hire";

const optionLabel = (f: FormField, o: string) => (f.key === "overall" ? OVERALL_LABEL[o as keyof typeof OVERALL_LABEL] : f.key === "probation" ? PROBATION_LABEL[o as keyof typeof PROBATION_LABEL] : o) ?? o;

function Rating({ value, onChange, label }: { value: number | undefined; onChange: (n: number) => void; label: string }) {
  return (
    <div className="flex gap-1" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => onChange(n)} className={`size-8 rounded-md border text-detail ${value === n ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted/40"}`}>{n}</button>
      ))}
    </div>
  );
}

function shown(v: unknown, f: FormField): string {
  if (v === undefined || v === null || v === "") return "—";
  return f.kind === "CHOICE" ? optionLabel(f, String(v)) : String(v);
}

export function ReviewPanel({ d }: { d: ReviewDetail }) {
  const router = useRouter();
  const [a, setA] = React.useState<Record<string, unknown>>({});
  const [busy, setBusy] = React.useState(false);
  const [correction, setCorrection] = React.useState("");
  const editable = d.access.canSubmit && !d.submittedAt;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-copy">Day-{d.milestoneDay} review · {d.employeeName}</CardTitle>
        <CardDescription>Due {fmtIst(d.dueAt)}{d.submittedAt ? ` · sent ${fmtIst(d.submittedAt)}${d.submittedBy ? ` by ${d.submittedBy}` : ""}` : ""}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border p-3 text-detail"><p className="text-meta text-muted-foreground">Attendance (from attendance records)</p><p>{d.system.attendance.value == null ? "—" : `${d.system.attendance.value}%`}</p><p className="text-meta text-muted-foreground">{d.system.attendance.formula}</p></div>
          <div className="rounded-lg border p-3 text-detail"><p className="text-meta text-muted-foreground">Retention (from the employee record)</p><p>{d.system.retention.value === "LEFT" ? `Left ${fmtIst(d.system.retention.exitAt)}` : "Still employed"}</p></div>
        </div>

        {d.form.filter((f) => f.kind !== "SYSTEM").map((f) => (
          <div key={f.key} className="space-y-1">
            <Label>{f.label}{f.required ? "" : " (optional)"}</Label>
            {!editable ? (
              <p className="text-detail">{shown(d.answers?.[f.key], f)}</p>
            ) : f.kind === "RATING" ? (
              <Rating label={f.label} value={a[f.key] as number | undefined} onChange={(n) => setA({ ...a, [f.key]: n })} />
            ) : f.kind === "CHOICE" ? (
              <select className="h-10 w-full rounded-[10px] border border-border bg-card px-2.5 text-[13px] text-foreground" value={(a[f.key] as string) ?? ""} onChange={(e) => setA({ ...a, [f.key]: e.target.value || undefined })} aria-label={f.label}>
                <option value="">Choose…</option>
                {f.options?.filter((o) => !(f.optionsFrom?.[o] != null && d.milestoneDay < f.optionsFrom[o]!)).map((o) => <option key={o} value={o}>{optionLabel(f, o)}</option>)}
              </select>
            ) : (
              <Textarea rows={2} value={(a[f.key] as string) ?? ""} onChange={(e) => setA({ ...a, [f.key]: e.target.value })} aria-label={f.label} />
            )}
          </div>
        ))}

        {d.feedback.length > 0 && (
          <div className="space-y-1 rounded-lg bg-muted/40 p-3 text-detail">
            <p className="text-meta font-medium text-muted-foreground">The new employee&apos;s own view</p>
            {d.feedback.map((f) => (
              <p key={f.milestoneDay}>Day {f.milestoneDay}: onboarding {f.onboardingQuality}/5 · manager support {f.managementSupport}/5 · role clarity {f.roleClarity}/5{f.comment ? ` — “${f.comment}”` : ""}</p>
            ))}
            {d.context.note && <p className="text-muted-foreground">{d.context.note}</p>}
          </div>
        )}

        {editable && (
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy} className="gap-1.5" onClick={async () => {
              setBusy(true);
              const clean = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined && v !== ""));
              const r = await submitHireReview({ id: d.id, answers: clean });
              setBusy(false);
              if (!r.success) { toast.error(r.error); return; }
              toast.success("Review sent. Thank you!");
              router.refresh();
            }}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />} Send review</Button>
            <span className="text-detail text-muted-foreground">Once sent it can&apos;t be edited, only corrected with a note.</span>
          </div>
        )}

        {d.corrections.length > 0 && (
          <div className="space-y-1 text-detail">
            <p className="text-meta font-medium text-muted-foreground">Corrections</p>
            {d.corrections.map((c, n) => <p key={n}>{fmtIst(c.at)}{c.by ? ` · ${c.by}` : ""}: {c.note}</p>)}
          </div>
        )}
        {d.submittedAt && d.access.canSubmit && (
          <div className="space-y-2">
            <Textarea rows={2} value={correction} onChange={(e) => setCorrection(e.target.value)} placeholder="Add a correction (kept beside the review, which stays unchanged)" aria-label="Correction" />
            <Button size="sm" variant="outline" disabled={busy || correction.trim().length < 10} onClick={async () => {
              setBusy(true);
              const r = await addReviewCorrection({ id: d.id, note: correction });
              setBusy(false);
              if (!r.success) { toast.error(r.error); return; }
              toast.success("Correction added.");
              setCorrection("");
              router.refresh();
            }}>Add correction</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function FeedbackForm({ milestoneDay }: { milestoneDay: number }) {
  const router = useRouter();
  const [f, setF] = React.useState<{ onboardingQuality?: number; managementSupport?: number; roleClarity?: number; comment: string }>({ comment: "" });
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="space-y-3">
      <p className="text-detail text-muted-foreground">Your answers help us improve how new people are welcomed. Your manager sees the ratings; only management and the HR head read your comment.</p>
      <div className="space-y-1"><Label>Quality of your onboarding</Label><Rating label="Onboarding" value={f.onboardingQuality} onChange={(n) => setF({ ...f, onboardingQuality: n })} /></div>
      <div className="space-y-1"><Label>Support from your manager</Label><Rating label="Manager support" value={f.managementSupport} onChange={(n) => setF({ ...f, managementSupport: n })} /></div>
      <div className="space-y-1"><Label>Clarity about your role</Label><Rating label="Role clarity" value={f.roleClarity} onChange={(n) => setF({ ...f, roleClarity: n })} /></div>
      <div className="space-y-1"><Label>Anything else? (optional)</Label><Textarea rows={2} value={f.comment} onChange={(e) => setF({ ...f, comment: e.target.value })} /></div>
      <Button size="sm" disabled={busy || !f.onboardingQuality || !f.managementSupport || !f.roleClarity} onClick={async () => {
        setBusy(true);
        const r = await submitNewHireFeedback({ milestoneDay, onboardingQuality: f.onboardingQuality!, managementSupport: f.managementSupport!, roleClarity: f.roleClarity!, comment: f.comment || undefined });
        setBusy(false);
        if (!r.success) { toast.error(r.error); return; }
        toast.success("Thank you.");
        router.refresh();
      }}>Send</Button>
    </div>
  );
}
