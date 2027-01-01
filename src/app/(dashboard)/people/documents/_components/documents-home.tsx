"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  FileText, Plus, Check, ExternalLink, Loader2, FileSignature, Sparkles, Copy, CheckCheck,
  CalendarClock, Users, Clock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { TabsContent } from "@/components/ui/tabs";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import { StatusPill } from "@/components/shared/status-pill";
import { formatDate } from "@/lib/utils";
import {
  createDocument, acknowledgeDocument, upsertDocumentTemplate, renderTemplate, getAckCoverage,
} from "@/actions/hr-documents.actions";
import { toast } from "sonner";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { IconTile, ListBody, ListCard, ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";

interface Category { id: string; name: string; scope: string }
interface EmpLite { id: string; firstName: string; lastName: string; empCode: string }
interface Template { id: string; name: string; body: string }
interface OrgDoc {
  id: string; title: string; version: number; fileUrl: string | null; requiresAck: boolean;
  expiryDate: string | null; category: { name: string } | null;
  acknowledgements?: { acknowledgedAt: string }[];
  _count: { acknowledgements: number };
}
interface ExpiringDoc {
  id: string; title: string; expiryDate: string; category: { name: string } | null;
  employee: { id: string; firstName: string; lastName: string } | null;
}

/** Whole days between now and an expiry date (negative = already expired). */
function daysUntil(iso: string): number {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(iso); end.setHours(0, 0, 0, 0);
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

const ROWS = "divide-y divide-[color:var(--look-rule,var(--border))]";
const ROW = "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-[15px] py-[13px] sm:px-[22px]";

/** The page's main buttons, for the title row. */
export function DocumentActions({
  categories, employees, canWrite, canAdmin,
}: {
  categories: Category[]; employees: EmpLite[]; canWrite: boolean; canAdmin: boolean;
}) {
  return (
    <>
      {canAdmin && <TemplateDialog />}
      {canWrite && <AddDocDialog categories={categories.filter((c) => c.scope === "ORG")} employees={employees} />}
    </>
  );
}

export function DocumentsHome({
  docs, employees, templates, expiring, canWrite, canAdmin, totalActive,
}: {
  docs: OrgDoc[]; employees: EmpLite[]; templates: Template[];
  expiring: ExpiringDoc[]; canWrite: boolean; canAdmin: boolean; totalActive: number;
}) {
  return (
    <ListCard>
      <RememberedTabs name="documents-home:tab" defaultValue="org" values={["org", "expiring", "templates"]}>
        <ListTabsList>
          <ListTabsTrigger value="org" count={docs.length}>Org documents</ListTabsTrigger>
          <ListTabsTrigger value="expiring" count={expiring.length}>Expiring soon</ListTabsTrigger>
          <ListTabsTrigger value="templates" count={templates.length}>Templates</ListTabsTrigger>
        </ListTabsList>

        <TabsContent value="org" className="mt-0">
          <ListBody>
            {docs.length === 0 ? (
              <EmptyState
                icon={<FileText />}
                title="No org documents yet"
                description={canWrite
                  ? "Add policies, handbooks and notices with Add document. You can ask everyone to confirm they have read one."
                  : "Policies, handbooks and notices show here once HR adds them."}
              />
            ) : (
              <div className={ROWS}>
                {docs.map((d) => <OrgDocCard key={d.id} doc={d} canRead={canWrite} totalActive={totalActive} />)}
              </div>
            )}
          </ListBody>
        </TabsContent>

        <TabsContent value="expiring" className="mt-0">
          <ListBody><ExpiringSection expiring={expiring} /></ListBody>
        </TabsContent>

        <TabsContent value="templates" className="mt-0">
          <ListBody>
            {templates.length === 0 ? (
              <EmptyState
                icon={<FileSignature />}
                title="No templates yet"
                description={`Create offer and confirmation letters with merge fields such as {{firstName}}.${canAdmin ? " Start with New template." : ""}`}
              />
            ) : (
              <div className={ROWS}>
                {templates.map((t) => (
                  <div key={t.id} className={ROW}>
                    <div className="flex min-w-0 items-center gap-[11px]">
                      <IconTile tone="purple"><FileSignature /></IconTile>
                      <span className={`${LOOK_ROW_NAME} truncate`}>{t.name}</span>
                    </div>
                    <div className="flex gap-2">
                      <RenderDialog template={t} employees={employees} />
                      {canAdmin && <TemplateDialog existing={t} />}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </ListBody>
        </TabsContent>
      </RememberedTabs>
    </ListCard>
  );
}

function OrgDocCard({ doc, canRead, totalActive }: { doc: OrgDoc; canRead: boolean; totalActive: number }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const acked = (doc.acknowledgements?.length ?? 0) > 0;

  async function ack() {
    setBusy(true);
    const res = await acknowledgeDocument(doc.id);
    setBusy(false);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success("Acknowledged");
    router.refresh();
  }

  return (
    <div className={ROW}>
      <div className="flex min-w-0 items-center gap-[11px]">
        <IconTile tone="purple"><FileText /></IconTile>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={LOOK_ROW_NAME}>{doc.title}</span>
            <span className="text-[12px] text-muted-foreground">v{doc.version}</span>
            {doc.requiresAck && <Badge variant="gold" dot>Ack required</Badge>}
          </div>
          <span className={LOOK_ROW_SUB}>
            {doc.category?.name ?? "Uncategorised"}
            {doc.expiryDate ? ` · expires ${formatDate(doc.expiryDate)}` : ""}
            {canRead && doc.requiresAck ? ` · ${doc._count.acknowledgements}/${totalActive} acknowledged` : ""}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canRead && doc.requiresAck && (
          <AckCoverageDialog documentId={doc.id} title={doc.title} totalActive={totalActive} ackedCount={doc._count.acknowledgements} />
        )}
        {doc.fileUrl && (
          <Button variant="ghost" size="sm" asChild className="h-10 gap-1.5 sm:h-8">
            <a href={doc.fileUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" /> Open</a>
          </Button>
        )}
        {doc.requiresAck && (
          acked ? (
            <Badge variant="teal" dot>Acknowledged</Badge>
          ) : (
            <Button variant="outline" size="sm" className="h-10 gap-1.5 sm:h-8" disabled={busy} onClick={ack}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Acknowledge
            </Button>
          )
        )}
      </div>
    </div>
  );
}

// ============================================================
// Expiring soon: documents whose expiry date is near or past
// ============================================================

function ExpiringSection({ expiring }: { expiring: ExpiringDoc[] }) {
  if (expiring.length === 0) {
    return (
      <EmptyState
        icon={<CalendarClock />}
        title="Nothing expires in the next 30 days"
        description="A document with an expiry date shows here as the date comes near."
      />
    );
  }
  return (
    <div className={ROWS}>
      {expiring.map((d) => {
        const left = daysUntil(d.expiryDate);
        const expired = left < 0;
        const badge = expired
          ? { label: `Expired ${Math.abs(left)}d ago`, variant: "red" as const }
          : left <= 14
            ? { label: left === 0 ? "Expires today" : `${left}d left`, variant: "gold" as const }
            : { label: `${left}d left`, variant: "grey" as const };
        return (
          <div key={d.id} className={ROW}>
            <div className="flex min-w-0 items-center gap-[11px]">
              <IconTile tone={expired ? "red" : left <= 14 ? "gold" : "grey"}><Clock /></IconTile>
              <div className="min-w-0">
                <span className={`${LOOK_ROW_NAME} truncate`}>{d.title}</span>
                <span className={LOOK_ROW_SUB}>
                  {d.category?.name ?? "Uncategorised"}
                  {d.employee ? ` · ${d.employee.firstName} ${d.employee.lastName}` : ""}
                  {` · expires ${formatDate(d.expiryDate)}`}
                </span>
              </div>
            </div>
            <Badge variant={badge.variant} dot>{badge.label}</Badge>
          </div>
        );
      })}
    </div>
  );
}

// ============================================================
// Acknowledgement coverage — who has / hasn't acknowledged
// ============================================================
type AckCoverage = {
  acked: { id: string; firstName: string; lastName: string; empCode: string; acknowledgedAt: string }[];
  pending: { id: string; firstName: string; lastName: string; empCode: string }[];
  totalActive: number;
};

function AckCoverageDialog({
  documentId, title, totalActive, ackedCount,
}: {
  documentId: string; title: string; totalActive: number; ackedCount: number;
}) {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [data, setData] = React.useState<AckCoverage | null>(null);

  async function load() {
    setBusy(true);
    const res = (await getAckCoverage(documentId)) as AckCoverage | null;
    setData(res);
    setBusy(false);
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next && !data) void load();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-10 gap-1.5 sm:h-8" aria-label={`${ackedCount} of ${totalActive} have acknowledged. See who.`}>
          <Users className="size-3.5" /> {ackedCount}/{totalActive}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Acknowledgements</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        {busy || !data ? (
          <div className="flex justify-center py-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-4 py-1">
            <div className="flex items-center gap-2 text-body">
              <StatusPill label={`${data.acked.length}/${data.totalActive} acknowledged`} hue="emerald" size="sm" />
              {data.pending.length > 0 && <StatusPill label={`${data.pending.length} pending`} hue="amber" size="sm" />}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-detail font-medium text-success">
                <CheckCheck className="size-3.5" /> Acknowledged
              </div>
              {data.acked.length === 0 ? (
                <p className="text-detail text-muted-foreground">Nobody has acknowledged this yet.</p>
              ) : (
                <ul className="max-h-40 space-y-1 overflow-y-auto">
                  {data.acked.map((e) => (
                    <li key={e.id} className="flex items-center justify-between rounded-md bg-muted/40 px-2.5 py-1.5 text-detail">
                      <span>{e.firstName} {e.lastName} <span className="text-muted-foreground">· {e.empCode}</span></span>
                      <span className="text-meta text-muted-foreground">{formatDate(e.acknowledgedAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-detail font-medium text-warning">
                <Clock className="size-3.5" /> Pending
              </div>
              {data.pending.length === 0 ? (
                <p className="text-detail text-muted-foreground">Everyone has acknowledged. 🎉</p>
              ) : (
                <ul className="max-h-40 space-y-1 overflow-y-auto">
                  {data.pending.map((e) => (
                    <li key={e.id} className="rounded-md bg-muted/40 px-2.5 py-1.5 text-detail">
                      {e.firstName} {e.lastName} <span className="text-muted-foreground">· {e.empCode}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AddDocDialog({
  categories, employees, forEmployeeId,
}: {
  categories: Category[]; employees: EmpLite[]; forEmployeeId?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [title, setTitle] = React.useState("");
  const [scope, setScope] = React.useState(forEmployeeId ? "EMPLOYEE" : "ORG");
  const [categoryId, setCategoryId] = React.useState("");
  const [fileUrl, setFileUrl] = React.useState("");
  const [employeeId, setEmployeeId] = React.useState(forEmployeeId ?? "");
  const [requiresAck, setRequiresAck] = React.useState(false);
  const [expiryDate, setExpiryDate] = React.useState("");

  async function save() {
    setError(null);
    if (!title.trim()) { setError("Title is required."); return; }
    setSaving(true);
    const res = await createDocument({
      title, scope, categoryId: categoryId || undefined, fileUrl: fileUrl || undefined,
      employeeId: scope === "EMPLOYEE" ? employeeId : undefined,
      requiresAck, expiryDate: expiryDate || undefined,
    });
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false); setTitle(""); setFileUrl(""); setRequiresAck(false); setExpiryDate("");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size={forEmployeeId ? "sm" : "default"} className="gap-1.5"><Plus className="size-4" /> Add document</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Add document</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5"><Label className="text-detail">Title</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Leave Policy 2026" /></div>
          {!forEmployeeId && (
            <div className="space-y-1.5"><Label className="text-detail">Scope</Label>
              <Select value={scope} onValueChange={setScope}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ORG">Org-wide</SelectItem>
                  <SelectItem value="EMPLOYEE">Specific employee</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {scope === "EMPLOYEE" && !forEmployeeId && (
            <div className="space-y-1.5"><Label className="text-detail">Employee</Label>
              <Select value={employeeId} onValueChange={setEmployeeId}>
                <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
                <SelectContent>
                  {employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.firstName} {e.lastName} · {e.empCode}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {categories.length > 0 && (
            <div className="space-y-1.5"><Label className="text-detail">Category</Label>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
                <SelectContent>
                  {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5"><Label className="text-detail">File link (Drive / storage URL)</Label>
            <Input value={fileUrl} onChange={(e) => setFileUrl(e.target.value)} placeholder="https://…" /></div>
          <div className="space-y-1.5"><Label className="text-detail">Expiry date (optional)</Label>
            <Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} /></div>
          {scope === "ORG" && (
            <label className="flex items-center gap-2 text-body">
              <input type="checkbox" checked={requiresAck} onChange={(e) => setRequiresAck(e.target.checked)} className="size-4" />
              Require read-acknowledgement from everyone
            </label>
          )}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving} className="gap-1.5">
            {saving && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TemplateDialog({ existing }: { existing?: Template }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [name, setName] = React.useState(existing?.name ?? "");
  const [body, setBody] = React.useState(existing?.body ?? "Dear {{firstName}},\n\nWe are pleased to offer you the role of {{designation}} at {{legalEntity}}, joining on {{dateOfJoining}}.\n\nWarm regards,\nPropertyPlush Group");

  async function save() {
    setError(null);
    setSaving(true);
    const res = await upsertDocumentTemplate({ id: existing?.id, name, body });
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false); router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {existing ? <Button variant="outline" size="sm" className="h-10 sm:h-8">Edit</Button> : <Button variant="outline" className="gap-1.5"><Plus className="size-4" /> New template</Button>}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit template" : "New template"}</DialogTitle>
          <DialogDescription>Use merge fields like {"{{firstName}}"}, {"{{designation}}"}, {"{{legalEntity}}"}, {"{{dateOfJoining}}"}.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5"><Label className="text-detail">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Offer letter" /></div>
          <div className="space-y-1.5"><Label className="text-detail">Body</Label>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} className="h-52 w-full resize-y rounded-lg border bg-background p-3 text-body outline-none focus:ring-2 focus:ring-ring" /></div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving} className="gap-1.5">
            {saving && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RenderDialog({ template, employees }: { template: Template; employees: EmpLite[] }) {
  const [open, setOpen] = React.useState(false);
  const [employeeId, setEmployeeId] = React.useState("");
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  async function render(id: string) {
    setEmployeeId(id); setBusy(true);
    const res = await renderTemplate(template.id, id);
    setBusy(false);
    setText(res.success ? res.data.text : "");
  }
  function copy() { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-10 gap-1.5 sm:h-8"><Sparkles className="size-3.5" /> Generate</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{template.name}</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <Select value={employeeId} onValueChange={render}>
            <SelectTrigger><SelectValue placeholder="Pick an employee to merge" /></SelectTrigger>
            <SelectContent>
              {employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.firstName} {e.lastName} · {e.empCode}</SelectItem>)}
            </SelectContent>
          </Select>
          {busy ? (
            <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
          ) : text ? (
            <div className="rounded-lg border bg-muted/30 p-3 text-body whitespace-pre-wrap">{text}</div>
          ) : null}
        </div>
        {text && (
          <DialogFooter>
            <Button variant="outline" onClick={copy} className="gap-1.5">
              {copied ? <CheckCheck className="size-4" /> : <Copy className="size-4" />} {copied ? "Copied" : "Copy"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
