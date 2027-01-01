"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Check, X, Loader2, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/utils";
import { decideChangeRequest } from "@/actions/hr-change-request.actions";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";

const FIELD_LABELS: Record<string, string> = {
  phone: "Phone", personalEmail: "Personal email", workLocation: "Work location",
};

export interface ChangeReq {
  id: string;
  employeeId: string;
  note: string | null;
  createdAt: string;
  changes: Record<string, { from: string | null; to: string }>;
  employee: { firstName: string; lastName: string; empCode: string } | null;
}

export function RequestsList({ requests }: { requests: ChangeReq[] }) {
  return (
    <SectionCard
      title="Review queue"
      description="Each request shows the detail on file, crossed out, and the new value asked for."
      action={requests.length > 0 ? <span className="text-[12.5px] text-muted-foreground">{requests.length} waiting</span> : undefined}
      flush
    >
      {requests.length === 0 ? (
        <EmptyState
          icon={<Inbox />}
          title="No change requests waiting"
          description="When someone asks to change their phone, email or work location from My profile, it shows here for you to approve."
        />
      ) : (
        <ul className="divide-y divide-[color:var(--look-rule,var(--border))] border-t border-[color:var(--look-rule,var(--border))]">
          {requests.map((r) => <Row key={r.id} req={r} />)}
        </ul>
      )}
    </SectionCard>
  );
}

function Row({ req }: { req: ChangeReq }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"APPROVED" | "REJECTED" | null>(null);

  async function decide(decision: "APPROVED" | "REJECTED") {
    setBusy(decision);
    const res = await decideChangeRequest(req.id, decision);
    setBusy(null);
    if (res && !res.success) {
      toast.error(res.error ?? "Failed to update change request");
      return;
    }
    router.refresh();
  }

  const name = req.employee ? `${req.employee.firstName} ${req.employee.lastName}` : "Employee";

  return (
    <li className="px-[15px] py-[14px] sm:px-[22px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-[11px]">
          <Face name={name} seed={req.employee?.empCode} />
          <div className="min-w-0">
            <Link href={`/people/${req.employeeId}`} className={`${LOOK_ROW_NAME} truncate outline-none hover:text-primary focus-visible:underline`}>{name}</Link>
            <span className={LOOK_ROW_SUB}>
              {req.employee?.empCode ? `${req.employee.empCode} · ` : ""}Asked {formatDateTime(req.createdAt)}
            </span>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="h-10 gap-1.5 sm:h-9" disabled={!!busy} onClick={() => decide("REJECTED")}>
            {busy === "REJECTED" ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />} Reject
          </Button>
          <Button className="h-10 gap-1.5 sm:h-9" disabled={!!busy} onClick={() => decide("APPROVED")}>
            {busy === "APPROVED" ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Approve
          </Button>
        </div>
      </div>
      <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-[13px] sm:ml-[45px] sm:grid-cols-[minmax(7rem,auto)_1fr]">
        {Object.entries(req.changes).map(([field, v]) => (
          <React.Fragment key={field}>
            <dt className="text-muted-foreground">{FIELD_LABELS[field] ?? field}</dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-x-2">
              <span className="break-all text-muted-foreground line-through">{v.from || "Nothing on file"}</span>
              <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <b className="break-all font-[620] text-foreground">{v.to}</b>
            </dd>
          </React.Fragment>
        ))}
      </dl>
      {req.note && <p className="mt-2 text-[12.5px] text-muted-foreground sm:ml-[45px]">“{req.note}”</p>}
    </li>
  );
}
