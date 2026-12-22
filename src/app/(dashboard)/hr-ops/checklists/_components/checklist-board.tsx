"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, CheckCircle2, ChevronDown, Cpu, FileText, Loader2, NotebookPen, Paperclip, Settings2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/ui/empty-state";
import { Donut } from "@/components/ui/donut";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { completeChecklistItem, explainMissedDay, getChecklistAttachment, verifyChecklistItem, type ChecklistRow, type MyChecklist, type TeamChecklist } from "@/actions/hr-ops-checklist.actions";
import type { ChecklistStatus } from "@/lib/hr-ops/checklist";
import { CHECK_STATE_LABEL, CHECKLIST_STATUS_LABEL, fmtIst } from "@/lib/hr-ops/labels";
import { cn } from "@/lib/utils";
import { openEvidence, readEvidenceFile } from "@/lib/hr-ops/open-evidence";

// ============================================================
// Daily checks (spec 5), release-2 shape (SIMPLE_HR_BRIEF): today's list
// first as big tick rows, then what waits for me to check, then anything
// still to close; the team view, templates and history sit under "More".
// ============================================================

const STATUS_HUE: Record<ChecklistStatus, Hue> = { OPEN: "blue", DONE: "emerald", AUTO_DONE: "teal", LATE_DONE: "amber", MISSED: "red" };
const isClosed = (s: ChecklistStatus) => s === "DONE" || s === "AUTO_DONE" || s === "LATE_DONE";

/** At most two small tags: the state that matters, then where checking stands. */
function Tags({ r }: { r: ChecklistRow }) {
  const tags: { label: string; hue: Hue }[] = [];
  if (r.overdue) tags.push({ label: "Overdue", hue: "red" });
  else if (r.status === "LATE_DONE" || r.status === "MISSED") tags.push({ label: CHECKLIST_STATUS_LABEL[r.status], hue: STATUS_HUE[r.status] });
  if (r.verificationStatus === "PENDING") tags.push({ label: CHECK_STATE_LABEL.PENDING, hue: "violet" });
  else if (r.verificationStatus === "VERIFIED") tags.push({ label: CHECK_STATE_LABEL.VERIFIED, hue: "emerald" });
  else if (r.verificationStatus === "REJECTED" && !isClosed(r.status)) tags.push({ label: CHECK_STATE_LABEL.REJECTED, hue: "rose" });
  if (!tags.length) return null;
  return <span className="flex flex-wrap items-center gap-1.5">{tags.slice(0, 2).map((t) => <StatusPill key={t.label} label={t.label} hue={t.hue} size="xs" />)}</span>;
}

function Files({ r }: { r: ChecklistRow }) {
  if (!r.attachments.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {r.attachments.map((a) => (
        <Button key={a.id} size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={async () => {
          const res = await getChecklistAttachment(a.id);
          if (!res.success) { toast.error(res.error); return; }
          openEvidence(res.data.data, res.data.fileName, res.data.mimeType);
        }}>
          <FileText className="size-3.5" /> {a.fileName}
        </Button>
      ))}
    </span>
  );
}

/**
 * One check as a big tick row. Ticking is one tap; only an item whose proof is
 * a note or a file opens a small box asking for exactly that.
 */
function TickRow({ r, showCompany, onChanged }: { r: ChecklistRow; showCompany: boolean; onChanged: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const done = isClosed(r.status);
  const auto = r.verification === "AUTO";
  const canTick = (r.status === "OPEN" || r.status === "MISSED") && !auto;
  const needsNote = r.evidenceRule === "NOTE";
  const needsFile = r.evidenceRule === "FILE" && r.attachments.length === 0;

  async function complete(withNote: string) {
    setBusy(true);
    try {
      const list = fileRef.current?.files ? Array.from(fileRef.current.files) : [];
      const files = await Promise.all(list.map(readEvidenceFile));
      const res = await completeChecklistItem(r.id, { note: withNote }, files);
      if (!res.success) { toast.error(res.error); return; }
      toast.success(res.data.status === "LATE_DONE" ? "Done — recorded as late." : r.verification === "VERIFIER" ? "Done — sent for checking." : "Done.");
      setOpen(false);
      setNote("");
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  function tap() {
    if (!canTick || busy) return;
    if (needsNote || needsFile) { setOpen(true); return; }
    void complete("");
  }

  const ask = needsNote ? "Add a short note on what you did — it's the proof for this one." : needsFile ? "Attach the proof (a PDF or picture) — this one needs a file." : null;

  return (
    <li id={`item-${r.id}`} className="scroll-mt-24 px-4 py-3 target:bg-primary/5 sm:px-5">
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={tap}
          disabled={!canTick || busy}
          aria-label={done ? `${r.title}: done` : canTick ? `Mark done: ${r.title}` : `${r.title}: checked automatically`}
          aria-pressed={done}
          className={cn(
            "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
            done ? "border-emerald-500 bg-emerald-500 text-white" : canTick ? "border-primary/50 hover:border-primary hover:bg-primary/10" : "border-dashed border-muted-foreground/40 text-muted-foreground",
          )}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : done ? <Check className="size-5" strokeWidth={3} /> : auto ? <Cpu className="size-4" /> : null}
        </button>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn("text-copy", done && "text-muted-foreground line-through decoration-muted-foreground/40")}>{r.title}</span>
            {showCompany && <span className="text-detail text-muted-foreground">· {r.company}</span>}
            <Tags r={r} />
          </div>
          <div className={cn("text-detail", !done && (r.overdue || r.status === "MISSED") ? "font-semibold text-destructive" : "text-muted-foreground")}>
            {done ? `Done ${fmtIst(r.completedAt)}` : `Due ${fmtIst(r.dueAt)}`}
            {auto && !done && " · ticks itself when the CRM shows it done"}
            {auto && r.autoDetail ? ` · ${r.autoDetail}` : ""}
          </div>
          {r.verifierComment && <div className="text-detail">Checker&apos;s note: {r.verifierComment}</div>}
          {r.note && <div className="text-detail text-muted-foreground">Your note: {r.note}</div>}
          <Files r={r} />
          {canTick && !open && !needsNote && !needsFile && (
            <button type="button" className="text-detail text-muted-foreground underline-offset-2 hover:underline" onClick={() => setOpen(true)}>Add a note or file</button>
          )}
          {open && (
            <div className="mt-1 space-y-2 rounded-lg border bg-muted/30 p-3">
              <div className="text-detail"><span className="font-medium">Done means:</span> {r.completionCriteria}</div>
              {ask && <div className="text-detail font-medium">{ask}</div>}
              {r.status === "MISSED" && <div className="text-detail text-destructive">Its time is over — it will be recorded as done late.</div>}
              {(needsNote || !needsFile) && (
                <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={needsNote ? "What you did" : "Note (optional)"} aria-label="Note" />
              )}
              {(needsFile || (!needsNote && r.attachments.length === 0)) && (
                <label className="flex flex-wrap items-center gap-2 text-detail">
                  <Paperclip className="size-4" />
                  <input ref={fileRef} type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" aria-label="Proof" />
                </label>
              )}
              {r.verification === "VERIFIER" && <div className="text-detail text-muted-foreground">A checker will look at it after you mark it done.</div>}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button size="sm" className="gap-1" disabled={busy} onClick={() => complete(note)}>{busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />} Mark done</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

/** A row in someone else's list (team view): read-only. */
function TeamRow({ r }: { r: ChecklistRow }) {
  return (
    <li className="space-y-1 px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-body"><span className="text-muted-foreground">{r.ownerName} · </span>{r.title}<span className="text-muted-foreground"> · {r.company}</span></span>
        <StatusPill label={r.overdue ? "Overdue" : CHECKLIST_STATUS_LABEL[r.status]} hue={r.overdue ? "red" : STATUS_HUE[r.status]} size="xs" />
        <span className="text-detail text-muted-foreground">Due {fmtIst(r.dueAt)}</span>
      </div>
      {r.note && <div className="text-detail text-muted-foreground">Note: {r.note}</div>}
      {r.verifierComment && <div className="text-detail">Checker&apos;s note: {r.verifierComment}</div>}
      <Files r={r} />
    </li>
  );
}

function CheckRow({ r, onChanged }: { r: ChecklistRow; onChanged: () => void }) {
  const [comment, setComment] = React.useState("");
  const [sendingBack, setSendingBack] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  async function decide(decision: "VERIFIED" | "REJECTED") {
    setBusy(true);
    const res = await verifyChecklistItem(r.id, { decision, comment });
    setBusy(false);
    if (!res.success) { toast.error(res.error); return; }
    toast.success(decision === "VERIFIED" ? "Checked." : "Sent back to the owner with your note.");
    onChanged();
  }
  return (
    <li id={`item-${r.id}`} className="scroll-mt-24 space-y-2 px-4 py-3 target:bg-primary/5 sm:px-5">
      <div className="text-copy">{r.ownerName} marked &ldquo;{r.title}&rdquo; done</div>
      <div className="text-detail text-muted-foreground">{r.company} · done {fmtIst(r.completedAt)} · due {fmtIst(r.dueAt)}</div>
      <div className="text-detail"><span className="font-medium">Done means:</span> {r.completionCriteria}</div>
      {r.note && <div className="text-detail">Their note: {r.note}</div>}
      <Files r={r} />
      {sendingBack ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input className="sm:max-w-md" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What still needs doing? (the owner sees this)" aria-label="Note for the owner" autoFocus />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => decide("REJECTED")}>Send back</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setSendingBack(false)}>Cancel</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button size="sm" className="gap-1" disabled={busy} onClick={() => decide("VERIFIED")}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Check it: done</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setSendingBack(true)}>Send back with a note</Button>
        </div>
      )}
    </li>
  );
}

function MissedDay({ d, onChanged }: { d: MyChecklist["missedDays"][number]; onChanged: () => void }) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <li className="space-y-2 px-4 py-3 sm:px-5">
      <div className="text-copy">{d.label}: {d.titles.length === 1 ? "1 check was missed" : `${d.titles.length} checks were missed`}</div>
      <div className="text-detail text-muted-foreground">{d.titles.join(" · ")}</div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input className="sm:max-w-xl" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="One short reason for the day" aria-label={`Reason for ${d.label}`} />
        <Button size="sm" disabled={busy} onClick={async () => {
          setBusy(true);
          const res = await explainMissedDay(d.dayKey, reason);
          setBusy(false);
          if (!res.success) { toast.error(res.error); return; }
          toast.success("Reason saved.");
          onChanged();
        }}>Give reason</Button>
      </div>
    </li>
  );
}

function TeamView({ team }: { team: TeamChecklist }) {
  const router = useRouter();
  const [from, setFrom] = React.useState(team.from);
  const [to, setTo] = React.useState(team.to);
  const go = (person?: string | null) => {
    const q = new URLSearchParams({ from, to });
    if (person) q.set("person", person);
    router.push(`/hr-ops/checklists?${q.toString()}#team`);
  };
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");
  return (
    <div className="space-y-4">
      <p className="text-detail text-muted-foreground">Checks due between the two dates. &ldquo;On time&rdquo; counts checks done by their deadline, including the automatic ones; done late never counts as on time.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-detail">From <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-detail">To <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Button size="sm" variant="outline" onClick={() => go(team.selected)}>Show</Button>
      </div>
      {team.people.length === 0 ? (
        <p className="text-body text-muted-foreground">No checks for the people you can see in these dates. Try a wider range.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-body">
            <thead className="text-meta uppercase tracking-wide text-muted-foreground">
              <tr className="text-left"><th className="py-2">Person</th><th>Checks</th><th>On time</th><th>Late</th><th>Missed</th><th>To do</th><th>On-time rate</th></tr>
            </thead>
            <tbody className="divide-y">
              {team.people.map((p) => (
                <tr key={p.employeeId} className={team.selected === p.employeeId ? "bg-muted/40" : ""}>
                  <td className="py-2"><button type="button" className="underline-offset-2 hover:underline" onClick={() => go(p.employeeId)}>{p.name}</button></td>
                  <td>{p.total}</td><td>{p.onTime + p.auto}</td><td>{p.late}</td><td className={p.missed ? "font-semibold text-destructive" : ""}>{p.missed}</td><td>{p.open}</td>
                  <td>{pct(p.onTime + p.auto, p.total - p.open)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {team.selected && (
        <div className="space-y-3">
          {team.reasons.length > 0 && (
            <div className="rounded-lg border p-3">
              <div className="mb-1 text-detail font-medium">Reasons given for missed days</div>
              <ul className="space-y-1 text-detail">{team.reasons.map((r) => <li key={r.dayKey}><span className="text-muted-foreground">{r.label}:</span> {r.reason}</li>)}</ul>
            </div>
          )}
          <ul className="divide-y rounded-lg border">{team.rows.map((r) => <TeamRow key={r.id} r={r} />)}</ul>
        </div>
      )}
    </div>
  );
}

function Section({ title, description, tone, children }: { title: string; description?: string; tone?: "danger"; children: React.ReactNode }) {
  return (
    <Card className={tone === "danger" ? "border-destructive/40" : undefined}>
      <CardHeader>
        <CardTitle className="text-copy">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="p-0"><ul className="divide-y">{children}</ul></CardContent>
    </Card>
  );
}

export function ChecklistBoard({ my, team, teamError, today, canManage }: { my: MyChecklist; team: TeamChecklist | null; teamError: string | null; today: string; canManage: boolean }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const showCompany = new Set(my.items.map((i) => i.company)).size > 1;
  const todays = my.items.filter((i) => i.frequency === "DAILY" && i.periodKey === today);
  const doneToday = todays.filter((i) => isClosed(i.status)).length;
  const pct = todays.length ? Math.round((doneToday / todays.length) * 100) : 0;
  const weekMonth = my.items.filter((i) => i.frequency !== "DAILY" && i.status !== "MISSED");
  const stillToClose = my.items.filter((i) => i.status === "MISSED" || (i.frequency === "DAILY" && i.periodKey < today && i.status === "OPEN"));
  const nothingMine = !my.hasEmployee || my.items.length === 0;
  const hasTeam = !!team || !!teamError;
  const openMore = nothingMine && my.toVerify.length === 0 && hasTeam;

  return (
    <div className="space-y-6">
      {/* 1. Today's list — the thing to do now. */}
      {!nothingMine && (
        <Card>
          <CardHeader className="flex-row items-center gap-4 space-y-0">
            {todays.length > 0 && <Donut value={pct} size={56} thickness={6} colorClass={pct === 100 ? "text-emerald-500" : "text-primary"} label={`${doneToday}/${todays.length}`} ariaLabel={`${doneToday} of ${todays.length} done today`} />}
            <div className="min-w-0 flex-1">
              <CardTitle className="text-title">Today</CardTitle>
              <CardDescription>
                {todays.length === 0
                  ? "No daily checks today — it's not one of your working days, or none are set for your role."
                  : doneToday === todays.length
                    ? "All done for today 🎉"
                    : `${doneToday} of ${todays.length} done. Tap the circle when you've done one.`}
              </CardDescription>
            </div>
          </CardHeader>
          {todays.length > 0 && (
            <CardContent className="p-0"><ul className="divide-y">{todays.map((r) => <TickRow key={r.id} r={r} showCompany={showCompany} onChanged={refresh} />)}</ul></CardContent>
          )}
        </Card>
      )}

      {/* 2. Waiting for me to check. */}
      {my.toVerify.length > 0 && (
        <Section title={`Waiting for you to check (${my.toVerify.length})`} description="The owner marked these done. Check each one, or send it back with a note saying what's missing.">
          {my.toVerify.map((r) => <CheckRow key={r.id} r={r} onChanged={refresh} />)}
        </Section>
      )}

      {/* 3. Anything still to close from earlier. */}
      {my.missedDays.length > 0 && (
        <Section title="Say why a day was missed" description="One short reason covers all of that day's missed checks." tone="danger">
          {my.missedDays.map((d) => <MissedDay key={d.dayKey} d={d} onChanged={refresh} />)}
        </Section>
      )}
      {stillToClose.length > 0 && (
        <Section title={`Still to close (${stillToClose.length})`} description="These stay here until they are done. They count as missed in your numbers and close as late." tone="danger">
          {stillToClose.map((r) => <TickRow key={r.id} r={r} showCompany={showCompany} onChanged={refresh} />)}
        </Section>
      )}

      {/* 4. This week's and this month's checks. */}
      {weekMonth.length > 0 && (
        <Section title="This week and this month" description={`${weekMonth.filter((r) => isClosed(r.status)).length} of ${weekMonth.length} done.`}>
          {weekMonth.map((r) => <TickRow key={r.id} r={r} showCompany={showCompany} onChanged={refresh} />)}
        </Section>
      )}

      {/* Nothing of my own (JOURNEY_AUDIT #17): say so, and point somewhere useful. */}
      {nothingMine && my.toVerify.length === 0 && (
        <EmptyState
          icon={<CheckCircle2 className="size-6" />}
          tone="success"
          title={my.templateCount === 0 ? "No daily checks are set up yet" : "Nothing on your list today"}
          description={
            my.templateCount === 0
              ? my.canAdminister
                ? "Add the standard daily, weekly and monthly checks in HR settings (\u201cAdd defaults\u201d), then look them over in Templates."
                : "Management adds them in HR settings. Once they exist, your checks appear here on your working days."
              : hasTeam || canManage
              ? "Daily checks belong to the HR team. You can see how the team is doing below, or set what gets checked."
              : "Checks appear here for the HR-ops role you hold, on your working days."
          }
          action={
            my.templateCount === 0 && my.canAdminister ? (
              <Button asChild size="sm" className="gap-1.5"><Link href="/hr-ops/settings"><Settings2 className="size-4" /> HR settings</Link></Button>
            ) : hasTeam || canManage ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                {hasTeam && <Button asChild size="sm" className="gap-1.5"><a href="#team"><Users className="size-4" /> See the team</a></Button>}
                {canManage && <Button asChild size="sm" variant="outline" className="gap-1.5"><Link href="/hr-ops/checklists/templates"><Settings2 className="size-4" /> Templates</Link></Button>}
              </div>
            ) : undefined
          }
        />
      )}

      {/* More: the team view, history, templates and the daily report. */}
      <details id="team" open={openMore} className="group rounded-xl border bg-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-5 py-4 text-copy font-medium">
          <span>More{hasTeam ? ": team and history" : ""}</span>
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="space-y-4 border-t px-5 py-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button asChild size="sm" variant="outline" className="gap-1.5"><Link href="/hr-ops/eod"><NotebookPen className="size-4" /> Daily report</Link></Button>
            {canManage && <Button asChild size="sm" variant="outline" className="gap-1.5"><Link href="/hr-ops/checklists/templates"><Settings2 className="size-4" /> Templates: what gets checked</Link></Button>}
          </div>
          {teamError && <p className="text-body text-destructive">{teamError}</p>}
          {team && <TeamView team={team} />}
        </div>
      </details>
    </div>
  );
}
