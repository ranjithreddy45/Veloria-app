"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, Plus, Star, Users, X } from "lucide-react";
import { toast } from "sonner";

import {
  createCandidate,
  setCandidateStage,
  updateCandidateResume,
} from "@/actions/recruit.actions";
import { FileUpload } from "@/components/ui/file-upload";
import { REC_CANDIDATE_STAGES } from "@/lib/recruit/constants";
import { FacetFilterRail, type FacetDef } from "@/components/shared/facet-filter-rail";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  RowTitle,
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
  TableRowChevron,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatDate, cn } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { Face, ListBody, ListCard, ListFooter, ListSearch, ListToolbar } from "@/components/ui/list-card";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { PageHeader } from "@/components/layout/page-header";

// ============================================================
// Types
// ============================================================

type Stage = (typeof REC_CANDIDATE_STAGES)[number];

interface CandidateRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  source: string | null;
  rating: number;
  stage: Stage;
  resumeUrl: string | null;
  owner: string | null;
  modifiedAt: string;
}

interface CandidatesData {
  rows: CandidateRow[];
  stageCounts: Record<string, number>;
}

// ============================================================
// Stage theming — one hue per stage, used by the funnel + pills
// ============================================================

const STAGE_HUE: Record<Stage, Hue> = {
  NEW: "slate",
  IN_REVIEW: "blue",
  AVAILABLE: "cyan",
  ENGAGED: "violet",
  OFFERED: "amber",
  HIRED: "emerald",
  REJECTED: "rose",
};

const STAGE_LABEL: Record<Stage, string> = {
  NEW: "New",
  IN_REVIEW: "In Review",
  AVAILABLE: "Available",
  ENGAGED: "Engaged",
  OFFERED: "Offered",
  HIRED: "Hired",
  REJECTED: "Rejected",
};

// ============================================================
// Stage funnel strip
// ============================================================

function StageStrip({ counts }: { counts: Record<string, number> }) {
  return (
    <MetricStrip className="sm:grid-flow-row sm:grid-cols-4 sm:gap-y-[18px] lg:grid-flow-col lg:grid-cols-none lg:gap-y-0">
      {REC_CANDIDATE_STAGES.map((stage) => (
        <StatTile key={stage} label={STAGE_LABEL[stage]} value={counts[stage] ?? 0} />
      ))}
    </MetricStrip>
  );
}

// ============================================================
// Rating — N/5 with star glyphs
// ============================================================

function Rating({ value }: { value: number }) {
  const v = Math.max(0, Math.min(5, Math.round(value)));
  return (
    <div className="inline-flex items-center gap-1" title={`${v}/5`}>
      <div className="flex items-center gap-px">
        {Array.from({ length: 5 }).map((_, i) => (
          <Star
            key={i}
            className={cn(
              "size-3.5",
              i < v ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"
            )}
          />
        ))}
      </div>
      <span className="text-meta tabular-nums text-muted-foreground">{v}/5</span>
    </div>
  );
}

// ============================================================
// Inline stage control — Select (write) or StatusPill (read-only)
// ============================================================

function StageCell({
  row,
  canWrite,
  onChanged,
}: {
  row: CandidateRow;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const [pending, setPending] = React.useState(false);

  if (!canWrite) {
    return (
      <StatusPill label={STAGE_LABEL[row.stage]} hue={STAGE_HUE[row.stage]} size="sm" />
    );
  }

  async function onChange(next: string) {
    if (next === row.stage) return;
    setPending(true);
    const res = await setCandidateStage(row.id, next);
    setPending(false);
    if (res.success) {
      toast.success(`Moved ${row.name} to ${STAGE_LABEL[next as Stage]}`);
      onChanged();
    } else {
      toast.error(res.error);
    }
  }

  return (
    <Select value={row.stage} onValueChange={onChange} disabled={pending}>
      <SelectTrigger size="sm" className="h-7 w-[140px] text-detail">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {REC_CANDIDATE_STAGES.map((s) => (
          <SelectItem key={s} value={s} className="text-detail">
            {STAGE_LABEL[s]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ============================================================
// Resume cell — link when present; attach control for write users
// ============================================================

function ResumeCell({
  row,
  canWrite,
  onChanged,
}: {
  row: CandidateRow;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const [pending, setPending] = React.useState(false);

  async function save(url: string | null) {
    setPending(true);
    const res = await updateCandidateResume(row.id, url);
    setPending(false);
    if (res.success) {
      toast.success(url ? "Resume attached." : "Resume removed.");
      onChanged();
    } else {
      toast.error(res.error);
    }
  }

  if (row.resumeUrl) {
    return (
      <div className="flex items-center gap-1.5">
        <a
          href={row.resumeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-detail font-medium text-primary hover:underline"
        >
          <FileText className="size-3.5" /> Resume
        </a>
        {canWrite && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="size-6 p-0 text-muted-foreground"
            onClick={() => save(null)}
            disabled={pending}
            title="Remove resume"
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>
    );
  }

  if (canWrite) {
    return (
      <FileUpload
        accept=".pdf,image/*"
        maxMB={1}
        label="Attach"
        variant="ghost"
        size="sm"
        disabled={pending}
        onUploaded={(dataUrl) => save(dataUrl)}
      />
    );
  }

  return <span className="text-detail text-muted-foreground">No resume</span>;
}

// ============================================================
// New-candidate dialog
// ============================================================

/** `quiet`: the white outlined button (the empty list), so the page keeps one wine button. */
function NewCandidateDialog({ quiet }: { quiet?: boolean } = {}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [resume, setResume] = React.useState<{ url: string; name: string } | null>(null);
  const [form, setForm] = React.useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    city: "",
    source: "",
  });

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.firstName.trim()) {
      toast.error("First name is required.");
      return;
    }
    setPending(true);
    const res = await createCandidate({
      firstName: form.firstName,
      lastName: form.lastName || undefined,
      email: form.email || undefined,
      phone: form.phone || undefined,
      city: form.city || undefined,
      source: form.source || undefined,
      resumeUrl: resume?.url || undefined,
    });
    setPending(false);
    if (res.success) {
      toast.success("Candidate added.");
      setForm({ firstName: "", lastName: "", email: "", phone: "", city: "", source: "" });
      setResume(null);
      setOpen(false);
      router.refresh();
    } else {
      toast.error(res.error);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className={quiet ? LOOK_BUTTON : LOOK_BUTTON_MAIN}>
          <Plus className="size-4" strokeWidth={2.4} aria-hidden /> New candidate
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>New candidate</DialogTitle>
            <DialogDescription>Add a candidate to your talent pool.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 py-4">
            <div className="space-y-1.5">
              <Label htmlFor="firstName">First name</Label>
              <Input
                id="firstName"
                value={form.firstName}
                onChange={(e) => set("firstName", e.target.value)}
                autoFocus
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lastName">Last name</Label>
              <Input
                id="lastName"
                value={form.lastName}
                onChange={(e) => set("lastName", e.target.value)}
              />
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={form.email}
                onChange={(e) => set("email", e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="phone">Phone</Label>
              <Input
                id="phone"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="city">City</Label>
              <Input
                id="city"
                value={form.city}
                onChange={(e) => set("city", e.target.value)}
              />
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label htmlFor="source">Source</Label>
              <Input
                id="source"
                placeholder="Referral, LinkedIn, Direct…"
                value={form.source}
                onChange={(e) => set("source", e.target.value)}
              />
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label>Resume</Label>
              {resume ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-border/80 bg-muted/40 px-3 py-2">
                  <span className="flex min-w-0 items-center gap-2 text-detail text-foreground">
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{resume.name}</span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-muted-foreground"
                    onClick={() => setResume(null)}
                    disabled={pending}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              ) : (
                <FileUpload
                  accept=".pdf,image/*"
                  maxMB={1}
                  label="Attach resume (PDF or image)"
                  variant="outline"
                  disabled={pending}
                  className="w-full"
                  onUploaded={(dataUrl, file) => setResume({ url: dataUrl, name: file.name })}
                />
              )}
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Adding…" : "Add candidate"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================
// Main
// ============================================================

const FACETS: FacetDef<CandidateRow>[] = [
  { key: "stage", label: "Stage", get: (c) => c.stage, format: (v) => STAGE_LABEL[v as Stage] ?? v },
  { key: "city", label: "City", get: (c) => c.city, max: 8 },
  { key: "source", label: "Source", get: (c) => c.source, max: 8 },
];

export function Candidates({
  data,
  canWrite,
}: {
  data: CandidatesData;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useRememberedState("candidates:search", "");
  const [faceted, setFaceted] = React.useState<CandidateRow[]>(data.rows);

  const handleFacetChange = React.useCallback((rows: CandidateRow[]) => {
    setFaceted(rows);
  }, []);

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return faceted;
    return faceted.filter((r) => r.name.toLowerCase().includes(q));
  }, [faceted, query]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Candidates"
        description="Review candidate sources, ratings and résumés before shortlisting."
        actions={canWrite ? <NewCandidateDialog /> : undefined}
      />
      <StageStrip counts={data.stageCounts} />

      <ListCard>
        <ListToolbar>
          <ListSearch value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name" aria-label="Search candidates by name" />
          <FacetFilterRail
            items={data.rows}
            facets={FACETS}
            onChange={handleFacetChange}
          />
        </ListToolbar>

        <ListBody>
          {visible.length === 0 ? (
            <EmptyState
              icon={<Users className="size-5" />}
              title={data.rows.length === 0 ? "No candidates yet" : "No matching candidates"}
              description={
                data.rows.length === 0
                  ? "Add your first candidate to start building the talent pool."
                  : "Try clearing filters or adjusting your search."
              }
              action={data.rows.length === 0 && canWrite ? <NewCandidateDialog quiet /> : undefined}
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Candidate</TableHead>
                    <TableHead>City</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead className="w-[130px]">Rating</TableHead>
                    <TableHead>Stage</TableHead>
                    <TableHead>Resume</TableHead>
                    <TableHead>Owner</TableHead>
                    <TableHead className="text-right">Updated</TableHead>
                    <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>
                        <RowTitle
                          lead={<Face name={row.name} seed={row.id} />}
                          sub={row.email || undefined}
                          href={`/recruitment/candidates/${row.id}`}
                        >
                          {row.name}
                        </RowTitle>
                      </TableCell>
                      <TableCell>{row.city || "—"}</TableCell>
                      <TableCell>{row.source || "—"}</TableCell>
                      <TableCell>
                        <Rating value={row.rating} />
                      </TableCell>
                      <TableCell>
                        <StageCell row={row} canWrite={canWrite} onChanged={() => router.refresh()} />
                      </TableCell>
                      <TableCell>
                        <ResumeCell row={row} canWrite={canWrite} onChanged={() => router.refresh()} />
                      </TableCell>
                      <TableCell>{row.owner || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatDate(row.modifiedAt)}
                      </TableCell>
                      <TableRowChevron href={`/recruitment/candidates/${row.id}`} label={`Open ${row.name}`} />
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </ListBody>
        {visible.length > 0 && (
          <ListFooter>
            {visible.length === data.rows.length
              ? `${data.rows.length.toLocaleString("en-IN")} candidate${data.rows.length === 1 ? "" : "s"}`
              : `${visible.length.toLocaleString("en-IN")} of ${data.rows.length.toLocaleString("en-IN")} candidates`}
          </ListFooter>
        )}
      </ListCard>
    </div>
  );
}
