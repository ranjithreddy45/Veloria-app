"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { StatusPill } from "@/components/shared/status-pill";
import { cn } from "@/lib/utils";
import { fmtIst } from "@/lib/hr-ops/labels";
import { DECISION_GROUPS, DECISION_GROUP_LABEL, countByGroup, waitedFor, type DecisionGroup } from "@/lib/hr-ops/decisions-sort";
import type { DecisionRow } from "@/lib/hr-ops/server/decisions";
import { decideHiringApproval, decideTimeRequest } from "@/actions/hr-ops-decide.actions";
import { LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";

type Filter = DecisionGroup | "all";

/** Filter chips by kind, then one row per decision: a sentence, who, how long it has waited, at most two tags, one button. */
export function DecideList({ rows }: { rows: DecisionRow[] }) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const [done, setDone] = React.useState<Set<string>>(() => new Set());
  const live = rows.filter((r) => !done.has(`${r.kind}:${r.id}`));
  const counts = countByGroup(live);
  const active: Filter = filter !== "all" && counts[filter] === 0 ? "all" : filter;
  const shown = active === "all" ? live : live.filter((r) => r.group === active);
  if (!rows.length) return null;
  if (!live.length) return <p className="text-body text-muted-foreground">All decided. Nothing else is waiting for you. 🎉</p>;

  const chips: Filter[] = ["all", ...DECISION_GROUPS.filter((g) => counts[g] > 0)];
  return (
    <div className="space-y-4">
      {chips.length > 2 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {chips.map((c) => (
            <Button
              key={c}
              type="button"
              size="sm"
              variant={active === c ? "default" : "outline"}
              className="rounded-full"
              aria-pressed={active === c}
              onClick={() => setFilter(c)}
            >
              {c === "all" ? "All" : DECISION_GROUP_LABEL[c]} <span className="tabular-nums opacity-80">{counts[c]}</span>
            </Button>
          ))}
        </div>
      )}
      <ul className="space-y-2">
        {shown.map((r) => (
          <DecisionRowView key={`${r.kind}:${r.id}`} row={r} onDone={() => setDone((s) => new Set(s).add(`${r.kind}:${r.id}`))} />
        ))}
      </ul>
    </div>
  );
}

function DecisionRowView({ row, onDone }: { row: DecisionRow; onDone: () => void }) {
  const [open, setOpen] = React.useState(false);
  const meta = [row.who, `waiting ${waitedFor(row.waitingSince)}`, row.dueAt ? `decide by ${fmtIst(row.dueAt)}` : null].filter(Boolean).join(" · ");
  return (
    <li className={`p-4 sm:p-5 ${LOOK_CARD}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {row.overdue && <StatusPill label="Overdue" hue="red" size="xs" />}
            <StatusPill label={DECISION_GROUP_LABEL[row.group]} hue={HUE[row.group]} size="xs" />
          </div>
          <p className="font-medium break-words">{row.title}</p>
          <p className="text-detail text-muted-foreground break-words">{meta}</p>
          {row.detail && <p className="text-detail text-muted-foreground break-words">{row.detail}</p>}
        </div>
        {row.inPlace ? (
          <Button type="button" className="w-full sm:w-auto" variant={open ? "outline" : "default"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? "Close" : row.button}
          </Button>
        ) : (
          <Link href={row.href} className={`${LOOK_BUTTON_MAIN} w-full sm:w-auto`}>{row.button}</Link>
        )}
      </div>
      {row.inPlace && open && <DecideInPlace row={row} onDone={onDone} />}
    </li>
  );
}

const HUE: Record<DecisionGroup, "violet" | "amber" | "sky" | "orange" | "pink"> = {
  tasks: "violet",
  time: "amber",
  hiring: "sky",
  double: "orange",
  disputes: "pink",
};

/** Approve, or decline with a reason, through the existing action. The server re-checks who may decide. */
function DecideInPlace({ row, onDone }: { row: DecisionRow; onDone: () => void }) {
  const router = useRouter();
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState<"yes" | "no" | null>(null);
  const minDecline = row.inPlace?.type === "time_request" ? 3 : 5;
  const id = `reason-${row.kind}-${row.id}`;

  const go = async (approve: boolean) => {
    if (!row.inPlace) return;
    setBusy(approve ? "yes" : "no");
    const r = row.inPlace.type === "time_request"
      ? await decideTimeRequest(row.inPlace.extensionId, approve, reason)
      : await decideHiringApproval(row.inPlace.approvalId, approve, reason);
    setBusy(null);
    if (!r.success) {
      toast.error(r.error);
      return;
    }
    const moveError = "moveError" in r.data ? (r.data as { moveError?: string }).moveError : undefined;
    if (moveError) toast.warning(`Approved, but the candidate couldn't be moved: ${moveError}`);
    else toast.success(approve ? "Approved." : "Declined. They'll see your reason.");
    onDone();
    router.refresh();
  };

  return (
    <div className="mt-3 space-y-2 border-t pt-3">
      <label htmlFor={id} className="text-detail font-medium">
        Reason <span className="font-normal text-muted-foreground">(needed to decline)</span>
      </label>
      <Textarea id={id} rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What you decided and why" />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="button" className="w-full sm:w-auto" disabled={busy !== null} onClick={() => go(true)}>
          {busy === "yes" && <Loader2 className="size-4 animate-spin" />} Approve
        </Button>
        <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={busy !== null || reason.trim().length < minDecline} onClick={() => go(false)}>
          {busy === "no" && <Loader2 className="size-4 animate-spin" />} Decline
        </Button>
        <Link href={row.href} className={cn("text-detail underline sm:ml-auto", busy && "pointer-events-none opacity-50")}>
          Open the details
        </Link>
      </div>
    </div>
  );
}
