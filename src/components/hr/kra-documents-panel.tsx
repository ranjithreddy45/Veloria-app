"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, Eye, FileText, Paperclip, Trash2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { removeKraDocument, uploadKraDocument, type KraDocRow } from "@/actions/hr-kra-doc.actions";
import {
  currentKraFy,
  KRA_DOC_ACCEPT,
  KRA_DOC_INLINE_MIME,
  KRA_DOC_MAX_BYTES,
  isValidKraPeriod,
  kraPeriodLabel,
  kraPeriodOptions,
} from "@/lib/hr/kra-documents";

// ============================================================
// KRA documents in one employee's account: grouped by year / month, with an
// upload form for whoever may add (HR, the KRA manager, the reporting manager,
// or the employee for their own supporting documents). Files open through
// /api/hr/kra-documents/[id], which checks access again.
// ============================================================

function human(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export function KraDocumentsPanel({
  employeeId,
  employeeName,
  rows,
  canUpload,
  isSelf,
  defaultPeriod,
}: {
  employeeId: string;
  employeeName: string;
  rows: KraDocRow[];
  canUpload: boolean;
  isSelf: boolean;
  /** Start the "For" choice here (e.g. the scorecard's month) instead of this financial year. */
  defaultPeriod?: string;
}) {
  const router = useRouter();
  const periods = React.useMemo(() => {
    const opts = kraPeriodOptions();
    // An older scorecard month is still offered, so its documents can be filed against it.
    if (defaultPeriod && isValidKraPeriod(defaultPeriod) && !opts.some((o) => o.value === defaultPeriod)) {
      opts.push({ value: defaultPeriod, label: kraPeriodLabel(defaultPeriod) });
    }
    return opts;
  }, [defaultPeriod]);
  const [period, setPeriod] = React.useState(
    defaultPeriod && isValidKraPeriod(defaultPeriod) ? defaultPeriod : currentKraFy()
  );
  const [title, setTitle] = React.useState("");
  const [note, setNote] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    e.target.value = ""; // the same file can be picked again after an error
    if (f && f.size > KRA_DOC_MAX_BYTES) {
      toast.error(`That file is ${human(f.size)}. Keep it under ${KRA_DOC_MAX_BYTES / 1_000_000} MB.`);
      return;
    }
    setFile(f);
    if (f && !title.trim()) setTitle(f.name.replace(/\.[^.]+$/, "").slice(0, 120));
  }

  async function upload() {
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error("Could not read that file."));
        r.readAsDataURL(file);
      });
      const res = await uploadKraDocument({ employeeId, period, title, fileName: file.name, dataUrl, note });
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(isSelf ? "Document added to your KRA." : `Document added to ${employeeName}'s KRA.`);
      setFile(null);
      setTitle("");
      setNote("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(d: KraDocRow) {
    if (!window.confirm(`Remove "${d.title}" (${d.periodLabel}) from this KRA?`)) return;
    const res = await removeKraDocument(d.id);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success("Document removed.");
    router.refresh();
  }

  // Group by period, keeping the server's order (newest period first).
  const groups: { label: string; items: KraDocRow[] }[] = [];
  for (const d of rows) {
    const g = groups.find((x) => x.label === d.periodLabel);
    if (g) g.items.push(d);
    else groups.push({ label: d.periodLabel, items: [d] });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">KRA documents</CardTitle>
        <p className="mt-1 text-detail text-muted-foreground">
          {isSelf
            ? "Your KRA sheet from HR or your manager, and any supporting documents you add."
            : `${employeeName}'s KRA sheet and supporting documents. ${employeeName.split(" ")[0]} sees these under My KRA.`}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {canUpload && (
          <div className="grid gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="kra-doc-period" className="text-detail">For</Label>
              <Select value={period} onValueChange={setPeriod}>
                <SelectTrigger id="kra-doc-period" className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {periods.map((p) => (
                    <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="kra-doc-title" className="text-detail">Document name</Label>
              <Input
                id="kra-doc-title"
                className="h-9"
                value={title}
                maxLength={120}
                placeholder={isSelf ? "e.g. Q3 sales proof" : "e.g. KRA sheet FY 2026-27"}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="kra-doc-note" className="text-detail">Note (optional)</Label>
              <Input
                id="kra-doc-note"
                className="h-9"
                value={note}
                maxLength={500}
                placeholder="Anything the reader should know"
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
              <input ref={fileRef} type="file" accept={KRA_DOC_ACCEPT} className="hidden" onChange={onPick} />
              <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>
                <Paperclip className="mr-1.5 size-3.5" />
                {file ? "Change file" : "Choose file"}
              </Button>
              <span className="min-w-0 flex-1 truncate text-detail text-muted-foreground">
                {file ? `${file.name} · ${human(file.size)}` : "PDF, photo, Excel or Word, up to 5 MB"}
              </span>
              <Button type="button" size="sm" onClick={upload} disabled={busy || !file || title.trim().length < 2}>
                <Upload className="mr-1.5 size-3.5" />
                {busy ? "Uploading…" : "Upload"}
              </Button>
            </div>
          </div>
        )}

        {rows.length === 0 ? (
          <p className="rounded-md border border-dashed border-border/70 px-3 py-6 text-center text-sm text-muted-foreground">
            No KRA documents yet.
          </p>
        ) : (
          <div className="space-y-4">
            {groups.map((g) => (
              <section key={g.label} className="space-y-1">
                <h4 className="text-meta font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</h4>
                <ul className="divide-y divide-border">
                  {g.items.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                      <div className="flex min-w-0 items-start gap-3">
                        <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium">
                            {d.title}
                            {d.bySelf && (
                              <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-meta font-normal text-muted-foreground">
                                {isSelf ? "Added by you" : "Added by the employee"}
                              </span>
                            )}
                          </p>
                          <p className="truncate text-detail text-muted-foreground">
                            {d.fileName} · {human(d.sizeBytes)}
                            {d.uploadedByName ? ` · ${d.uploadedByName}` : ""} · {dateFmt.format(new Date(d.createdAt))}
                          </p>
                          {d.note && <p className="mt-0.5 text-detail text-muted-foreground">{d.note}</p>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {KRA_DOC_INLINE_MIME.has(d.mimeType) && (
                          <Button asChild variant="outline" size="sm" className="h-8">
                            <a href={`/api/hr/kra-documents/${d.id}`} target="_blank" rel="noopener noreferrer">
                              <Eye className="mr-1.5 size-3.5" />
                              View
                            </a>
                          </Button>
                        )}
                        <Button asChild variant="outline" size="sm" className="h-8">
                          <a href={`/api/hr/kra-documents/${d.id}?download=1`}>
                            <Download className="mr-1.5 size-3.5" />
                            Download
                          </a>
                        </Button>
                        {d.canRemove && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 text-destructive hover:text-destructive"
                            aria-label={`Remove ${d.title}`}
                            onClick={() => remove(d)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
