"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Users,
  CalendarClock,
  BadgeCheck,
  Trophy,
  Plus,
  FileSearch,
  Loader2,
  Columns3,
  Rows3,
} from "lucide-react";

import {
  createApplication,
  setApplicationStage,
} from "@/actions/recruit.actions";
import { REC_APP_STAGES } from "@/lib/recruit/constants";
import { FacetFilterRail, type FacetDef } from "@/components/shared/facet-filter-rail";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  RowTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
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
import { cn } from "@/lib/utils";
import { LOOK_BOARD, LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_COUNT, LOOK_COUNT_OFF, LOOK_LANE, LOOK_LANE_EDGES, LOOK_LANE_HEAD, LOOK_TICKET } from "@/lib/ui/workspace-look";
import { Face, ListBody, ListCard, ListFooter, ListToolbar } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { ViewTabs } from "@/components/ui/view-tabs";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { PageHeader } from "@/components/layout/page-header";

// ============================================================
// Types
// ============================================================

type Stage =
  | "SCREENING"
  | "SUBMISSIONS"
  | "INTERVIEW"
  | "OFFERED"
  | "HIRED"
  | "REJECTED"
  | "ARCHIVED";

interface App {
  id: string;
  name: string;
  candidateName: string;
  postingTitle: string;
  stage: Stage;
  rating: number | null;
  candidateId: string;
  jobOpeningId: string;
  modifiedAt: string;
}

interface Options {
  users: { id: string; name: string }[];
  openings: { id: string; title: string }[];
  candidates: { id: string; name: string }[];
}

// ============================================================
// Stage metadata
// ============================================================

const STAGE_LABEL: Record<Stage, string> = {
  SCREENING: "Screening",
  SUBMISSIONS: "Submissions",
  INTERVIEW: "Interview",
  OFFERED: "Offered",
  HIRED: "Hired",
  REJECTED: "Rejected",
  ARCHIVED: "Archived",
};

const STAGE_HUE: Record<Stage, Hue> = {
  SCREENING: "slate",
  SUBMISSIONS: "slate",
  INTERVIEW: "blue",
  OFFERED: "amber",
  HIRED: "emerald",
  REJECTED: "rose",
  ARCHIVED: "slate",
};

// Ordered pipeline shown in the stepper (terminal stages excluded).
const PIPELINE: Stage[] = ["SCREENING", "SUBMISSIONS", "INTERVIEW", "OFFERED", "HIRED"];

// ============================================================
// Stage stepper — dots for the ordered pipeline, current one filled.
// ============================================================

function StageStepper({ stage }: { stage: Stage }) {
  if (stage === "REJECTED") return <StatusPill label="Rejected" hue="rose" size="xs" />;
  if (stage === "ARCHIVED") return <StatusPill label="Archived" hue="slate" size="xs" />;

  const idx = PIPELINE.indexOf(stage);
  return (
    <div className="flex items-center gap-1" aria-label={`Stage: ${STAGE_LABEL[stage]}`}>
      {PIPELINE.map((s, i) => {
        const reached = idx >= 0 && i <= idx;
        const current = i === idx;
        return (
          <React.Fragment key={s}>
            <span
              aria-hidden
              title={STAGE_LABEL[s]}
              className={cn(
                "size-2 shrink-0 rounded-full transition-premium",
                current
                  ? "bg-primary ring-2 ring-primary/25"
                  : reached
                    ? "bg-primary/60"
                    : "bg-muted-foreground/25",
              )}
            />
            {i < PIPELINE.length - 1 && (
              <span
                aria-hidden
                className={cn(
                  "h-px w-3 shrink-0",
                  idx >= 0 && i < idx ? "bg-primary/50" : "bg-muted-foreground/20",
                )}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

// ============================================================
// Inline stage change Select
// ============================================================

function StageSelect({
  app,
  canWrite,
  wide,
}: {
  app: App;
  canWrite: boolean;
  /** Fill the width of its box (a card on the board). */
  wide?: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);

  async function onChange(next: string) {
    if (next === app.stage) return;
    setPending(true);
    const res = await setApplicationStage(app.id, next);
    setPending(false);
    if (res.success) {
      toast.success(`${app.candidateName} moved to ${STAGE_LABEL[next as Stage] ?? next}`);
      router.refresh();
    } else {
      toast.error(res.error);
    }
  }

  return (
    <Select value={app.stage} onValueChange={onChange} disabled={!canWrite || pending}>
      <SelectTrigger size="sm" aria-label={`Stage of ${app.candidateName}`} className={cn("h-10 text-xs sm:h-8", wide ? "w-full" : "w-[150px]")}>
        {pending ? (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Updating…
          </span>
        ) : (
          <SelectValue />
        )}
      </SelectTrigger>
      <SelectContent>
        {REC_APP_STAGES.map((s) => (
          <SelectItem key={s} value={s} className="text-xs">
            {STAGE_LABEL[s as Stage] ?? s}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ============================================================
// New-application Dialog
// ============================================================

/** `quiet`: the white outlined button (the empty list), so the page keeps one wine button. */
function NewApplicationDialog({ options, quiet }: { options: Options; quiet?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  // "pick" = choose an existing candidate; "type" = type a new applicant's name.
  const [mode, setMode] = React.useState<"pick" | "type">("pick");
  const [candidateId, setCandidateId] = React.useState("");
  const [candidateName, setCandidateName] = React.useState("");
  const [jobOpeningId, setJobOpeningId] = React.useState("");
  const [pending, setPending] = React.useState(false);

  const ready =
    !!jobOpeningId && (mode === "pick" ? !!candidateId : !!candidateName.trim());

  function reset() {
    setMode("pick");
    setCandidateId("");
    setCandidateName("");
    setJobOpeningId("");
  }

  async function onSubmit() {
    if (!jobOpeningId) {
      toast.error("Pick a job opening.");
      return;
    }
    if (mode === "pick" ? !candidateId : !candidateName.trim()) {
      toast.error("Pick a candidate or type an applicant name.");
      return;
    }
    setPending(true);
    const res = await createApplication({
      jobOpeningId,
      candidateId: mode === "pick" ? candidateId : undefined,
      candidateName: mode === "type" ? candidateName.trim() : undefined,
    });
    setPending(false);
    if (res.success) {
      toast.success("Application created.");
      setOpen(false);
      reset();
      router.refresh();
    } else {
      toast.error(res.error);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <button type="button" className={quiet ? LOOK_BUTTON : LOOK_BUTTON_MAIN}>
          <Plus className="size-4" strokeWidth={2.4} aria-hidden /> New application
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New application</DialogTitle>
          <DialogDescription>
            Add an applicant to an open requisition. They&apos;ll start in screening.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-1">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium text-muted-foreground">Applicant</Label>
              <button
                type="button"
                className="text-meta font-medium text-primary hover:underline"
                onClick={() => setMode((m) => (m === "pick" ? "type" : "pick"))}
              >
                {mode === "pick" ? "Type a name instead" : "Pick from talent pool"}
              </button>
            </div>
            {mode === "pick" ? (
              <Select value={candidateId} onValueChange={setCandidateId}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select a candidate" />
                </SelectTrigger>
                <SelectContent>
                  {options.candidates.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <>
                <Input
                  value={candidateName}
                  onChange={(e) => setCandidateName(e.target.value)}
                  placeholder="e.g. Karthik Kumar"
                  autoFocus
                />
                <p className="text-meta text-muted-foreground">
                  A new candidate will be created and linked to this opening.
                </p>
              </>
            )}
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-muted-foreground">Job opening</Label>
            <Select value={jobOpeningId} onValueChange={setJobOpeningId}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select a job opening" />
              </SelectTrigger>
              <SelectContent>
                {options.openings.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={pending || !ready}>
            {pending && <Loader2 className="size-4 animate-spin" />}
            Create application
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================
// Main
// ============================================================

export function Applications({
  apps,
  options,
  canWrite,
}: {
  apps: App[];
  options: Options;
  canWrite: boolean;
}) {
  const [filtered, setFiltered] = React.useState<App[]>(apps);
  const onChange = React.useCallback((rows: App[]) => setFiltered(rows), []);
  // Board or list: the same applications, the same stage control on each.
  const [view, setView] = useRememberedState<"board" | "list">("applications:view", "board", {
    accept: (v) => v === "board" || v === "list",
  });
  // One column per step of the pipeline; Rejected and Archived only when the
  // filtered list holds one.
  const lanes = React.useMemo(() => {
    const order: Stage[] = [...PIPELINE, "REJECTED", "ARCHIVED"];
    return order
      .map((st) => ({ key: st, label: STAGE_LABEL[st], rows: filtered.filter((a) => a.stage === st) }))
      .filter((l) => PIPELINE.includes(l.key) ? l.key !== "SUBMISSIONS" || l.rows.length > 0 : l.rows.length > 0);
  }, [filtered]);

  const counts = React.useMemo(() => {
    const by = (s: Stage) => apps.filter((a) => a.stage === s).length;
    return {
      screening: by("SCREENING") + by("SUBMISSIONS"),
      interviewing: by("INTERVIEW"),
      offered: by("OFFERED"),
      hired: by("HIRED"),
    };
  }, [apps]);

  const facets = React.useMemo<FacetDef<App>[]>(
    () => [
      {
        key: "stage",
        label: "Stage",
        get: (a) => a.stage,
        format: (v) => STAGE_LABEL[v as Stage] ?? v,
      },
      {
        key: "posting",
        label: "Posting",
        get: (a) => a.postingTitle,
        max: 8,
      },
    ],
    [],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Applications"
        description="Advance candidates from screening to a signed offer and handoff to HR."
        actions={canWrite ? <NewApplicationDialog options={options} /> : undefined}
      />
      {/* StatTiles */}
      <MetricStrip>
        <StatTile
          label="In screening"
          value={counts.screening}
          accent="gold"
          icon={<Users className="size-4" />}
        />
        <StatTile
          label="Interviewing"
          value={counts.interviewing}
          accent="blue"
          icon={<CalendarClock className="size-4" />}
        />
        <StatTile
          label="Offered"
          value={counts.offered}
          accent="amber"
          icon={<BadgeCheck className="size-4" />}
        />
        <StatTile
          label="Hired"
          value={counts.hired}
          accent="emerald"
          icon={<Trophy className="size-4" />}
        />
      </MetricStrip>

      <ListCard>
        <ListToolbar
          end={
            <ViewTabs
              variant="segment"
              label="Show applications as"
              value={view}
              onValueChange={setView}
              options={[
                { value: "board", label: "Board", icon: Columns3 },
                { value: "list", label: "List", icon: Rows3 },
              ]}
            />
          }
        >
          {/* One "Filter by" button; a popover on a laptop, a sheet on a phone. */}
          <FacetFilterRail items={apps} facets={facets} onChange={onChange} />
        </ListToolbar>

        <ListBody>
          {filtered.length === 0 ? (
            <EmptyState
              icon={<FileSearch className="size-5" />}
              title="No applications"
              description={
                apps.length === 0
                  ? "Once candidates start applying to openings, they'll show up here."
                  : "No applications match the current filters. Try clearing a facet."
              }
              action={canWrite && apps.length === 0 ? <NewApplicationDialog options={options} quiet /> : undefined}
            />
          ) : view === "board" ? (
            <div className={`${LOOK_BOARD} p-3 sm:px-[22px] sm:py-4`}>
              {lanes.map((lane, i) => (
                <section key={lane.key} aria-label={`${lane.label}: ${lane.rows.length}`} className={cn(LOOK_LANE, LOOK_LANE_EDGES[i % LOOK_LANE_EDGES.length])}>
                  <div className={LOOK_LANE_HEAD}>
                    <span>{lane.label}</span>
                    <span className={cn(LOOK_COUNT, LOOK_COUNT_OFF)}>{lane.rows.length}</span>
                  </div>
                  {lane.rows.length === 0 ? (
                    <p className="px-[3px] pb-1 text-[12px] text-muted-foreground">No one here.</p>
                  ) : (
                    lane.rows.map((a) => (
                      <article key={a.id} className={LOOK_TICKET}>
                        <span className="block w-full truncate text-[12px] text-muted-foreground">{a.postingTitle}</span>
                        <a
                          href={`/recruitment/candidates/${a.candidateId}`}
                          className="flex min-h-10 w-full items-center gap-2 rounded-[8px] text-[13.7px] font-[620] text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
                        >
                          <Face name={a.candidateName} seed={a.candidateId} className="size-[26px] text-[10.5px]" />
                          <span className="min-w-0 truncate">{a.candidateName}</span>
                        </a>
                        <div className="mt-1 w-full border-t border-[color:var(--look-rule,var(--border))] pt-[9px]">
                          <StageSelect app={a} canWrite={canWrite} wide />
                        </div>
                      </article>
                    ))
                  )}
                </section>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Application</TableHead>
                  <TableHead>Candidate</TableHead>
                  <TableHead>Progress</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Change stage</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <RowTitle lead={<Face name={a.candidateName} seed={a.candidateId} />} sub={a.postingTitle}>{a.name}</RowTitle>
                    </TableCell>
                    <TableCell>
                      <a
                        href={`/recruitment/candidates/${a.candidateId}`}
                        className="inline-flex min-h-10 items-center rounded-[8px] outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
                      >
                        {a.candidateName}
                      </a>
                    </TableCell>
                    <TableCell>
                      <StageStepper stage={a.stage} />
                    </TableCell>
                    <TableCell>
                      <StatusPill
                        label={STAGE_LABEL[a.stage]}
                        hue={STAGE_HUE[a.stage]}
                        size="xs"
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end">
                        <StageSelect app={a} canWrite={canWrite} />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </div>
          )}
        </ListBody>
        {filtered.length > 0 && (
          <ListFooter>
            {filtered.length === apps.length
              ? `${apps.length.toLocaleString("en-IN")} application${apps.length === 1 ? "" : "s"}`
              : `${filtered.length.toLocaleString("en-IN")} of ${apps.length.toLocaleString("en-IN")} applications`}
          </ListFooter>
        )}
      </ListCard>
    </div>
  );
}
