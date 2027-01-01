// ============================================================
// ApprovalsInbox: DRAFT (unposted) journal entries waiting for a sign-off.
// Read-only: every row links across to /finance to act. Empty = a calm
// "all caught up" EmptyState.
// ============================================================

import { CheckCircle2, Inbox } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, ListRow, SectionCard } from "@/components/ui/list-card";
import { formatINR, formatDate } from "@/lib/utils";
import type { ApprovalRow } from "@/actions/finance-cockpit.actions";

interface ApprovalsInboxProps {
  approvals: ApprovalRow[];
  count: number;
}

export function ApprovalsInbox({ approvals, count }: ApprovalsInboxProps) {
  return (
    <SectionCard
      title="Approvals inbox"
      action={
        count > 0 ? (
          <Badge variant="gold" dot className="numeric">
            {count} pending
          </Badge>
        ) : undefined
      }
      flush
    >
      {approvals.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="size-5" />}
          tone="success"
          title="All caught up"
          description="No draft entries are waiting for approval."
        />
      ) : (
        approvals.map((a) => (
          <ListRow
            key={a.id}
            href={a.href}
            lead={
              <IconTile tone="gold">
                <Inbox />
              </IconTile>
            }
            title={a.narration || a.entryNo || "Untitled draft entry"}
            sub={`${a.entryNo ? `${a.entryNo} · ` : ""}${formatDate(a.date)}`}
            end={<b className="font-[650] tabular-nums text-foreground">{formatINR(a.total)}</b>}
            mark="chevron"
          />
        ))
      )}
    </SectionCard>
  );
}
