// ============================================================
// "To decide" (release 2, UX_REDESIGN_PROPOSAL 4.2): one list of everything
// waiting on this person's decision, and one count that equals its length.
//
// Every source goes through its EXISTING access rule — none is re-implemented:
//   time requests, task checks  getApprovalCentre        (tasks switch; management / task-verifier.ts)
//   daily checks to check       getMyChecklist.toVerify  (checklists switch; ownedAccess.canVerify)
//   hiring                      getRecruitmentQueue + getMyRecruitmentPart, mapped with the
//                               same definition as their shared hiring count (recruitment switch)
//   things to double-check      listIntegrityFlags       (integrity switch; integrityAccess.canReview)
//   score disputes              scorecardAccess.isManagement, never the person who raised it —
//                               the rule decideScoreDispute applies (scorecard switch)
//
// The action-based sources read the signed-in session themselves, so they are
// used only when `viewer` is the signed-in person (anything else gets none of
// them — never someone else's list). A source that fails or is switched off
// adds nothing; it never breaks the page.
// ============================================================

import "server-only";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { scorecardAccess, type Viewer } from "@/lib/hr-ops/access";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { readStoredInputs } from "@/lib/hr-ops/scorecard-io";
import { periodLabel } from "@/lib/hr-ops/scorecard";
import { CHECK_FREQUENCY_LABEL, fmtIst } from "@/lib/hr-ops/labels";
import { sortDecisions, type DecisionGroup, type DecisionKind } from "@/lib/hr-ops/decisions-sort";
import { getApprovalCentre } from "@/actions/hr-ops-followup.actions";
import { getMyChecklist } from "@/actions/hr-ops-checklist.actions";
import { listIntegrityFlags } from "@/actions/hr-ops-integrity.actions";
import { getMyRecruitmentPart, getRecruitmentQueue, type MyPartData, type QueueData } from "@/actions/hr-ops-recruitment.actions";

/** The contract the Today page and the bell read (ISO strings). */
export interface DecisionItem {
  id: string;
  kind: string;
  title: string;
  who: string | null;
  waitingSince: string;
  dueAt: string | null;
  href: string;
  overdue: boolean;
}

/** What the inbox page needs on top: the chip, a detail line, the button, and whether it can be decided in place. */
export interface DecisionRow extends DecisionItem {
  kind: DecisionKind;
  group: DecisionGroup;
  detail: string | null;
  /** The one button. Opens `href` unless `inPlace` is set. */
  button: string;
  /** Decided right in the list through the existing server action (spec 4.2: simple approve/decline with a reason). */
  inPlace: { type: "time_request"; extensionId: string } | { type: "hiring_approval"; approvalId: string } | null;
}

export interface MyDecisions {
  rows: DecisionRow[];
  /** Outside HR-ops, one line with a link (as on the old approvals page). Not part of the count. */
  elsewhere: { leaveApprovals: number };
}

type Source = (viewer: Viewer, now: Date) => Promise<DecisionRow[]>;

const name = (e: { firstName: string; lastName: string | null } | null | undefined) => (e ? [e.firstName, e.lastName].filter(Boolean).join(" ") : null);
const isPast = (iso: string | null, now: Date) => iso != null && Date.parse(iso) < now.getTime();

/** True when `viewer` is the signed-in person, so session-reading actions return *their* items. */
async function viewerIsSession(viewer: Viewer): Promise<boolean> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id === viewer.userId;
}

async function safely(label: string, run: () => Promise<DecisionRow[]>): Promise<DecisionRow[]> {
  try {
    return await run();
  } catch (e) {
    console.error("[HR_OPS_DECIDE]", label, e);
    return [];
  }
}

// ------------------------------------------------------------
// Tasks: time requests and finished tasks to check (approval centre)
// ------------------------------------------------------------
const fromApprovalCentre: Source = async () => {
  const res = await getApprovalCentre(); // tasks switch + who may decide, inside
  if (!res.success || !res.data.items.length) return [];
  const taskIds = Array.from(new Set(res.data.items.map((i) => i.taskId)));
  const people = await prisma.hrTask.findMany({ where: { id: { in: taskIds } }, select: { id: true, assignee: { select: { firstName: true, lastName: true } } } });
  const assignee = new Map(people.map((t) => [t.id, name(t.assignee)]));
  return res.data.items.map((i): DecisionRow => {
    if (i.kind === "Deadline request") {
      const asked = i.detail.replace("New deadline asked: ", "");
      return {
        id: i.id, kind: "time_request", group: "time", title: `More time on ${i.title}`, who: assignee.get(i.taskId) ?? null,
        waitingSince: i.waitingSince, dueAt: i.dueAt, href: `/hr-ops/tasks/${i.taskId}`, overdue: i.overdue,
        detail: Number.isNaN(Date.parse(asked)) ? null : `Asks for a new deadline: ${fmtIst(asked)}`, button: "Decide", inPlace: { type: "time_request", extensionId: i.id },
      };
    }
    return {
      id: i.id, kind: "task_check", group: "tasks", title: `Check ${i.title}`, who: assignee.get(i.taskId) ?? null,
      waitingSince: i.waitingSince, dueAt: i.dueAt, href: `/hr-ops/tasks/${i.taskId}`, overdue: i.overdue,
      detail: `${i.code} · sent for checking`, button: "Check it", inPlace: null,
    };
  });
};

// ------------------------------------------------------------
// Daily (weekly, monthly) checks waiting to be checked
// ------------------------------------------------------------
const fromChecklists: Source = async () => {
  const res = await getMyChecklist(); // checklists switch + ownedAccess.canVerify, inside
  if (!res.success) return [];
  return res.data.toVerify.map((r): DecisionRow => ({
    id: r.id, kind: "daily_check", group: "tasks", title: `Check ${r.title}`, who: r.ownerName || null,
    waitingSince: r.completedAt ?? r.dueAt, dueAt: null, href: "/hr-ops/checklists", overdue: false,
    detail: CHECK_FREQUENCY_LABEL[r.frequency as keyof typeof CHECK_FREQUENCY_LABEL] ?? null, button: "Check it", inPlace: null,
  }));
};

// ------------------------------------------------------------
// Hiring — the same items the shared hiring count counts (waitingFrom in
// hr-ops-recruitment.actions.ts), each once: requisitions to decide, approvals
// I may decide, conflicts I may review, candidates needing an evaluator,
// interviews I owe feedback for, evaluations I haven't declared on.
// ------------------------------------------------------------
export function hiringRows(
  q: QueueData,
  m: MyPartData,
  now: Date,
  since: { evaluator: Map<string, string>; assignment: Map<string, string> },
): DecisionRow[] {
  const rows: DecisionRow[] = [];
  const cand = new Map(m.candidates.map((c) => [c.id, c]));
  const candName = (id: string, fallback?: string) => cand.get(id)?.name ?? fallback ?? "a candidate";

  for (const r of q.requisitions) {
    rows.push({
      id: r.id, kind: "hiring_request", group: "hiring", title: `Hiring request: ${r.title} (${r.company})`, who: r.raisedBy,
      waitingSince: r.raisedAt, dueAt: r.dueAt, href: `/hr-ops/recruitment/${r.id}`, overdue: isPast(r.dueAt, now),
      detail: r.reason || null, button: "Review", inPlace: null,
    });
  }

  // Approvals I may decide: the queue's decidable ones and My part's, each once.
  const qa = new Map(q.approvals.filter((a) => a.canDecide).map((a) => [a.id, a]));
  const ma = new Map(m.approvals.map((a) => [a.id, a]));
  for (const id of new Set([...qa.keys(), ...ma.keys()])) {
    const a = qa.get(id);
    const mine = ma.get(id);
    const candidateId = a?.candidateId ?? mine!.candidateId;
    const label = a?.label ?? mine!.label;
    const dueAt = a?.dueAt ?? mine?.dueAt ?? null;
    // In place only when the server will accept it: I've declared for this stage and I'm not conflicted (fairHiringCheck).
    const c = cand.get(candidateId);
    const declared = mine && c && !c.conflicted && (mine.needs === "OFFER" ? c.declaredOffer : c.declaredEvaluation);
    rows.push({
      id, kind: "hiring_approval", group: "hiring", title: `${label} for ${candName(candidateId, a?.candidate)}`, who: a?.requestedBy ?? mine?.requestedBy ?? null,
      waitingSince: a?.requestedAt ?? dueAt ?? now.toISOString(), dueAt, href: mine ? "/hr-ops/recruitment/my-part" : "/hr-ops/recruitment/approvals", overdue: isPast(dueAt, now),
      detail: [a?.detail ?? mine?.detail, a?.reason ?? mine?.reason].filter(Boolean).join(" · ") || null,
      button: declared ? "Decide" : "Declare and decide", inPlace: declared ? { type: "hiring_approval", approvalId: id } : null,
    });
  }

  for (const c of q.conflicts.filter((x) => x.canReview)) {
    rows.push({
      id: c.id, kind: "hiring_conflict", group: "hiring", title: `Possible conflict: ${c.person} and ${c.candidate}`, who: c.person,
      waitingSince: c.createdAt, dueAt: null, href: "/hr-ops/recruitment/approvals", overdue: false, detail: c.detail || null, button: "Review", inPlace: null,
    });
  }

  for (const n of q.needEvaluator) {
    rows.push({
      id: n.candidateId, kind: "hiring_evaluator", group: "hiring", title: `${n.candidate} needs an independent evaluator`, who: n.people.join(", ") || null,
      waitingSince: since.evaluator.get(n.candidateId) ?? now.toISOString(), dueAt: null, href: "/hr-ops/recruitment/approvals", overdue: false,
      detail: "Someone here has a relationship with this candidate.", button: "Assign", inPlace: null,
    });
  }

  for (const i of m.interviews) {
    rows.push({
      id: i.id, kind: "hiring_interview", group: "hiring", title: `Interview feedback for ${candName(i.candidateId)}`, who: candName(i.candidateId),
      waitingSince: i.scheduledAt, dueAt: i.feedbackDueAt, href: "/hr-ops/recruitment/my-part", overdue: isPast(i.feedbackDueAt, now),
      detail: i.round || null, button: "Write feedback", inPlace: null,
    });
  }

  for (const e of m.evaluations.filter((x) => !cand.get(x.candidateId)?.declaredEvaluation)) {
    rows.push({
      id: e.id, kind: "hiring_declaration", group: "hiring", title: `Declare any relationship with ${candName(e.candidateId)}`, who: candName(e.candidateId),
      waitingSince: since.assignment.get(e.id) ?? now.toISOString(), dueAt: null, href: "/hr-ops/recruitment/my-part", overdue: false,
      detail: "Needed before you evaluate. One click when there is none.", button: "Declare", inPlace: null,
    });
  }
  return rows;
}

const fromHiring: Source = async (_viewer, now) => {
  const [q, m] = await Promise.all([getRecruitmentQueue(), getMyRecruitmentPart()]); // recruitment switch + who may decide, inside
  if (!q.success || !m.success) return [];
  // When each was first waiting, for display only (the lists above don't carry it).
  const needIds = q.data.needEvaluator.map((n) => n.candidateId);
  const evalIds = m.data.evaluations.map((e) => e.id);
  const [conflicts, assignments] = await Promise.all([
    needIds.length ? prisma.recConflict.findMany({ where: { candidateId: { in: needIds }, status: { not: "DISMISSED" } }, select: { candidateId: true, createdAt: true }, orderBy: { createdAt: "asc" } }) : [],
    evalIds.length ? prisma.recEvaluatorAssignment.findMany({ where: { id: { in: evalIds } }, select: { id: true, createdAt: true } }) : [],
  ]);
  const evaluator = new Map<string, string>();
  for (const c of conflicts) if (!evaluator.has(c.candidateId)) evaluator.set(c.candidateId, c.createdAt.toISOString());
  const rows = hiringRows(q.data, m.data, now, { evaluator, assignment: new Map(assignments.map((a) => [a.id, a.createdAt.toISOString()])) });
  const total = q.data.waiting?.total;
  if (total != null && total !== rows.length) console.warn("[HR_OPS_DECIDE] hiring rows", rows.length, "differ from the hiring count", total);
  return rows;
};

// ------------------------------------------------------------
// Things to double-check (integrity flags I may review)
// ------------------------------------------------------------
const fromIntegrity: Source = async () => {
  const res = await listIntegrityFlags({ status: "OPEN" }); // integrity switch + integrityAccess, inside
  if (!res.success) return [];
  return res.data
    .filter((f) => f.status === "OPEN" && f.access.canReview)
    .map((f): DecisionRow => ({
      id: f.id, kind: "double_check", group: "double", title: f.title, who: f.subjectName,
      waitingSince: f.raisedAt, dueAt: null, href: `/hr-ops/integrity?flag=${encodeURIComponent(f.id)}`, overdue: false,
      detail: [f.kindLabel, f.subjectNote ? "They have explained" : null].filter(Boolean).join(" · ") || null, button: "Review", inPlace: null,
    }));
};

// ------------------------------------------------------------
// Score disputes to decide. There is no listing action; this applies exactly
// decideScoreDispute's rule: scorecardAccess(...).isManagement over the
// snapshot's covered companies, and never the person who raised it.
// ------------------------------------------------------------
const fromDisputes: Source = async (viewer) => {
  if (!(await isHrOpsFlagOn("scorecard"))) return [];
  const open = await prisma.hrScoreDispute.findMany({
    where: { kind: "DISPUTE", status: "OPEN", raisedById: { not: viewer.userId } },
    orderBy: { raisedAt: "asc" },
    take: 200,
    select: { id: true, reason: true, raisedAt: true, raisedById: true, snapshot: { select: { subjectEmployeeId: true, subjectUserId: true, legalEntityId: true, periodKey: true, inputs: true } } },
  });
  const mine = open.filter((d) =>
    d.raisedById !== viewer.userId &&
    scorecardAccess(viewer, { subjectEmployeeId: d.snapshot.subjectEmployeeId, subjectUserId: d.snapshot.subjectUserId ?? "", legalEntityId: d.snapshot.legalEntityId, companies: readStoredInputs(d.snapshot.inputs).companies }).isManagement,
  );
  if (!mine.length) return [];
  const emps = await prisma.employee.findMany({ where: { id: { in: Array.from(new Set(mine.map((d) => d.snapshot.subjectEmployeeId))) } }, select: { id: true, firstName: true, lastName: true } });
  const who = new Map(emps.map((e) => [e.id, name(e)]));
  return mine.map((d): DecisionRow => {
    const person = who.get(d.snapshot.subjectEmployeeId) ?? null;
    return {
      id: d.id, kind: "score_dispute", group: "disputes", title: `${person ?? "Someone"} disputes their ${periodLabel(d.snapshot.periodKey)} score`, who: person,
      waitingSince: d.raisedAt.toISOString(), dueAt: null,
      href: `/hr-ops/scorecard?employee=${encodeURIComponent(d.snapshot.subjectEmployeeId)}&month=${encodeURIComponent(d.snapshot.periodKey)}`,
      overdue: false, detail: d.reason || null, button: "Review", inPlace: null,
    };
  });
};

// ------------------------------------------------------------
// The list and the count
// ------------------------------------------------------------
const SESSION_SOURCES: [string, Source][] = [["tasks", fromApprovalCentre], ["checklists", fromChecklists], ["hiring", fromHiring], ["integrity", fromIntegrity]];
const VIEWER_SOURCES: [string, Source][] = [["disputes", fromDisputes]];

/** Every decision waiting on `viewer`, with what the inbox page needs. Overdue first, then oldest first. */
export async function listMyDecisionRows(viewer: Viewer, opts?: { limit?: number }): Promise<DecisionRow[]> {
  const now = new Date();
  const sources = [...VIEWER_SOURCES, ...((await viewerIsSession(viewer)) ? SESSION_SOURCES : [])];
  const all = (await Promise.all(sources.map(([label, run]) => safely(label, () => run(viewer, now))))).flat();
  const sorted = sortDecisions(all);
  return opts?.limit != null && opts.limit >= 0 ? sorted.slice(0, opts.limit) : sorted;
}

/** The contract: everything waiting on me, overdue first, then oldest first. */
export async function listMyDecisions(viewer: Viewer, opts?: { limit?: number }): Promise<DecisionItem[]> {
  return (await listMyDecisionRows(viewer, opts)).map(({ id, kind, title, who, waitingSince, dueAt, href, overdue }) => ({ id, kind, title, who, waitingSince, dueAt, href, overdue }));
}

/** The one count (sidebar badge, Today, the inbox header): always `listMyDecisions(viewer).length`. */
export async function countMyDecisions(viewer: Viewer): Promise<number> {
  return (await listMyDecisions(viewer)).length;
}

/** Leave requests waiting on me (outside HR-ops; one line with a link). The same count the approval centre shows. */
export async function countLeaveWaiting(viewer: Viewer): Promise<number> {
  if (!viewer.employeeId) return 0;
  try {
    return await prisma.leaveRequest.count({ where: { approverId: viewer.employeeId, status: "PENDING" } });
  } catch (e) {
    console.error("[HR_OPS_DECIDE] leave", e);
    return 0;
  }
}

/** The inbox page in one call. */
export async function getMyDecisions(viewer: Viewer): Promise<MyDecisions> {
  const [rows, leaveApprovals] = await Promise.all([listMyDecisionRows(viewer), countLeaveWaiting(viewer)]);
  return { rows, elsewhere: { leaveApprovals } };
}
