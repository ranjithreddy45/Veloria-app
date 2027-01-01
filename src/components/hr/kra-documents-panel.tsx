"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, Eye, FileText, Paperclip, Trash2, Upload } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import { KRA_UPLOAD_EVENT } from "./kra-upload-button";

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
  formOnDemand = false,
}: {
  employeeId: string;
  employeeName: string;
  rows: KraDocRow[];
  canUpload: boolean;
  isSelf: boolean;
  /** Start the "For" choice here (e.g. the scorecard's month) instead of this financial year. */
  defaultPeriod?: string;
  /**
   * My KRA (the owner's design): the page's heading holds "Add document"
   * (<KraUploadButton />) and the upload form opens when it is pressed. With
   * no documents yet the form is open from the start. Everywhere else the
   * form is always on the page.
   */
  formOnDemand?: boolean;
}) {
  const router = useRouter();
  const [formOpen, setFormOpen] = React.useState(!formOnDemand || rows.length === 0);
  const formRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!formOnDemand) return;
    const open = () => {
      setFormOpen(true);
      // Wait for the form to be on the page, then bring it into view and start typing.
      requestAnimationFrame(() => {
        formRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        formRef.current?.querySelector<HTMLInputElement>("#kra-doc-title")?.focus({ preventScroll: true });
      });
    };
    window.addEventListener(KRA_UPLOAD_EVENT, open);
    return () => window.removeEventListener(KRA_UPLOAD_EVENT, open);
  }, [formOnDemand]);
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

  // View, Download and Remove for one document: at the row's end on a laptop,
  // under the document's words on a phone (so the name keeps the row's width).
  const actionsFor = (d: KraDocRow) => (
    <>
      {KRA_DOC_INLINE_MIME.has(d.mimeType) && (
        <Button asChild variant="outline" size="sm" className="max-md:h-10 md:h-8">
          <a href={`/api/hr/kra-documents/${d.id}`} target="_blank" rel="noopener noreferrer" aria-label={`View ${d.title}`}>
            <Eye className="mr-1.5 size-3.5" />
            View
          </a>
        </Button>
      )}
      <Button asChild variant="outline" size="sm" className="max-md:h-10 md:h-8">
        <a href={`/api/hr/kra-documents/${d.id}?download=1`} aria-label={`Download ${d.title}`}>
          <Download className="mr-1.5 size-3.5" />
          Download
        </a>
      </Button>
      {d.canRemove && (
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive md:h-8"
          aria-label={`Remove ${d.title}`}
          onClick={() => remove(d)}
        >
          <Trash2 className="size-3.5" />
        </Button>
      )}
    </>
  );

  return (
    <SectionCard
      flush
      title="KRA documents"
      description={
        isSelf
          ? "Your KRA sheet from HR or your manager, and any supporting documents you add."
          : `${employeeName}'s KRA sheet and supporting documents. ${employeeName.split(" ")[0]} sees these under My KRA.`
      }
      action={
        rows.length > 0 ? (
          <span className="text-[12.5px] text-muted-foreground">
            <span className="numeric font-semibold text-foreground">{rows.length}</span>{" "}
            {rows.length === 1 ? "document" : "documents"}
          </span>
        ) : undefined
      }
    >
      {/* With no documents the form is always shown: the empty card below points at it. */}
      {canUpload && (formOpen || rows.length === 0) && (
        <div className="px-[15px] pb-[15px] sm:px-[22px] sm:pb-[18px]">
          <div ref={formRef} className="grid scroll-mt-24 gap-3 rounded-[11px] border border-border bg-muted/30 p-3 sm:grid-cols-2 sm:p-4">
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
        </div>
      )}

      {rows.length === 0 ? (
        <div className="border-t border-[color:var(--look-rule,var(--border))]">
          <EmptyState
            icon={<FileText />}
            title="No KRA documents yet"
            description={
              canUpload
                ? "Choose a file above and press Upload. It is filed under the year or month you pick."
                : "The KRA sheet shows here once HR or the manager adds it."
            }
          />
        </div>
      ) : (
        <div className="border-t border-[color:var(--look-rule,var(--border))]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Document</TableHead>
                <TableHead className="max-md:hidden">For</TableHead>
                <TableHead className="max-md:hidden">Added by</TableHead>
                <TableHead className="max-md:hidden"><span className="sr-only">Open</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="[&_td]:py-3 [&_tr:last-child]:border-b-0">
              {rows.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="w-full max-w-[420px] whitespace-normal">
                    <div className="flex min-w-0 items-center gap-[11px]">
                      <IconTile tone="purple"><FileText /></IconTile>
                      <div className="min-w-0">
                        <div className={cn(LOOK_ROW_NAME, "flex flex-wrap items-center gap-x-2 gap-y-1 break-words")}>
                          {d.title}
                          {d.bySelf && <Badge variant="grey">{isSelf ? "Added by you" : "Added by the employee"}</Badge>}
                        </div>
                        <div className={cn(LOOK_ROW_SUB, "break-all")}>
                          {d.fileName} · {human(d.sizeBytes)}
                        </div>
                        {/* Phone: the two columns that do not fit sit under the name. */}
                        <div className={cn(LOOK_ROW_SUB, "md:hidden")}>
                          {d.periodLabel}
                          {d.uploadedByName ? ` · ${d.uploadedByName}` : ""} · {dateFmt.format(new Date(d.createdAt))}
                        </div>
                        {d.note && <div className={cn(LOOK_ROW_SUB, "break-words")}>{d.note}</div>}
                        <div className="mt-2 flex items-center gap-1.5 md:hidden">{actionsFor(d)}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="max-md:hidden">{d.periodLabel}</TableCell>
                  <TableCell className="max-md:hidden">
                    <div className="text-foreground">{d.uploadedByName ?? "—"}</div>
                    <div className="numeric text-[12px] text-muted-foreground">{dateFmt.format(new Date(d.createdAt))}</div>
                  </TableCell>
                  <TableCell className="max-md:hidden">
                    <div className="flex items-center justify-end gap-1.5">{actionsFor(d)}</div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </SectionCard>
  );
}
