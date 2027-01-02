"use client";

// ============================================================
// Enquiry notes + call log — the same multi-note thread leads have, scoped to
// a Contact. Reads/writes go through the shared crm-note actions, so an
// enquiry note is the same record type as a lead note.
// ============================================================

import { useEffect, useState, useCallback } from "react";
import { toast } from "sonner";
import { INDIA_TZ } from "@/lib/india-time";
import { StickyNote, Phone, Pencil, Trash2, Check, X, Plus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  listCrmNotes, addCrmNote, editCrmNote, deleteCrmNote, type CrmNoteDTO,
} from "@/actions/crm-note.actions";
import {
  CALL_OUTCOMES, CALL_OUTCOME_HINT, callOutcomeLabel, isCallOutcome,
} from "@/lib/crm/call-outcome";

const timeAgo = (iso: string) => {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: INDIA_TZ });
};

/** Editable notes + call log for an enquiry. Multiple notes; author edits/deletes own. */
export function EnquiryNotesPanel({ contactId }: { contactId: string }) {
  const [notes, setNotes] = useState<CrmNoteDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<"NOTE" | "CALL">("NOTE");
  // No default outcome: the rep must say what happened on the call.
  const [callOutcome, setCallOutcome] = useState("");
  const needsOutcome = mode === "CALL" && !isCallOutcome(callOutcome);
  const [editId, setEditId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");

  const load = useCallback(async () => {
    const res = await listCrmNotes({ contactId });
    if (res.success) setNotes(res.data);
    else toast.error(res.error);
    setLoading(false);
  }, [contactId]);

  useEffect(() => { load(); }, [load]);

  async function add() {
    const body = draft.trim();
    if (!body || needsOutcome) return;
    setBusy(true);
    try {
      const res = await addCrmNote({
        contactId, kind: mode, body,
        callOutcome: mode === "CALL" ? callOutcome : null,
      });
      if (!res.success) { toast.error(res.error); return; }
      setDraft("");
      if (mode === "CALL") setCallOutcome("");
      toast.success(mode === "CALL" ? "Call logged" : "Note added");
      await load();
    } finally { setBusy(false); }
  }

  async function saveEdit(id: string) {
    const body = editBody.trim();
    if (!body) return;
    setBusy(true);
    try {
      const res = await editCrmNote(id, { body });
      if (!res.success) { toast.error(res.error); return; }
      setEditId(null);
      await load();
    } finally { setBusy(false); }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      const res = await deleteCrmNote(id);
      if (!res.success) { toast.error(res.error); return; }
      await load();
    } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <StickyNote className="size-4 text-primary" /> Notes &amp; calls
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Composer */}
        <div className="space-y-2 rounded-xl border bg-muted/30 p-3">
          <div className="flex items-center gap-2">
            <Button size="sm" variant={mode === "NOTE" ? "default" : "outline"} className="h-7 gap-1.5" onClick={() => setMode("NOTE")}>
              <StickyNote className="size-3.5" /> Note
            </Button>
            <Button size="sm" variant={mode === "CALL" ? "default" : "outline"} className="h-7 gap-1.5" onClick={() => setMode("CALL")}>
              <Phone className="size-3.5" /> Log call
            </Button>
            {mode === "CALL" && (
              <Select value={callOutcome} onValueChange={setCallOutcome}>
                <SelectTrigger className="h-7 w-40 text-xs" aria-label="Call outcome"><SelectValue placeholder="What happened?" /></SelectTrigger>
                <SelectContent>{CALL_OUTCOMES.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
            )}
          </div>
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={2}
            placeholder={mode === "CALL" ? "What was discussed on the call?" : "Add a note…"}
            className="text-sm"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="gap-1.5" onClick={add} disabled={busy || !draft.trim() || needsOutcome}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              {mode === "CALL" ? "Log call" : "Add note"}
            </Button>
            {needsOutcome && <span className="text-xs text-muted-foreground">{CALL_OUTCOME_HINT}</span>}
          </div>
        </div>

        {/* Thread */}
        {loading ? (
          <p className="text-body text-muted-foreground">Loading…</p>
        ) : notes.length === 0 ? (
          <EmptyState
            className="py-8"
            icon={<StickyNote />}
            title="No notes yet"
            description="Log every call and conversation here — it stays on the enquiry for whoever picks it up next."
          />
        ) : (
          <ul className="space-y-2">
            {notes.map((n) => (
              <li key={n.id} className="rounded-xl border bg-card p-3 text-sm shadow-card">
                <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                  {n.kind === "CALL" ? <Phone className="size-3.5 text-blue-600" /> : <StickyNote className="size-3.5" />}
                  {n.kind === "CALL" && n.callOutcome && (
                    <Badge variant="outline" className="h-4 px-1 text-meta">
                      {callOutcomeLabel(n.callOutcome)}
                    </Badge>
                  )}
                  <span>{n.authorName ?? "Someone"}</span>
                  <span>· {timeAgo(n.createdAt)}</span>
                  {n.editedAt && <span className="italic">(edited)</span>}
                  {n.canEdit && editId !== n.id && (
                    <span className="ml-auto flex gap-1">
                      <button
                        className="text-muted-foreground hover:text-foreground"
                        aria-label="Edit note"
                        onClick={() => { setEditId(n.id); setEditBody(n.body); }}
                      >
                        <Pencil className="size-3.5" />
                      </button>
                      <button
                        className="text-muted-foreground hover:text-destructive"
                        aria-label="Delete note"
                        onClick={() => remove(n.id)}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </span>
                  )}
                </div>
                {editId === n.id ? (
                  <div className="space-y-1.5">
                    <Textarea value={editBody} onChange={(e) => setEditBody(e.target.value)} rows={2} className="text-sm" />
                    <div className="flex gap-1.5">
                      <Button size="sm" className="h-7 gap-1" onClick={() => saveEdit(n.id)} disabled={busy}>
                        <Check className="size-3.5" /> Save
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 gap-1" onClick={() => setEditId(null)}>
                        <X className="size-3.5" /> Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap">{n.body}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
