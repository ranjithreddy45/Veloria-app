"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, Check, CheckCheck, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";
import { StatusPill } from "@/components/shared/status-pill";
import { formatDate } from "@/lib/utils";
import { acknowledgeDocument } from "@/actions/hr-documents.actions";

interface MyAckDoc {
  id: string; title: string; version: number; fileUrl: string | null;
  expiryDate: string | null; category: { name: string } | null;
  acknowledgements: { acknowledgedAt: string }[];
}

export function MyAckDocuments({ docs }: { docs: MyAckDoc[] }) {
  // Still-to-acknowledge first, then the ones already signed off.
  const sorted = [...docs].sort(
    (a, b) => Number(a.acknowledgements.length > 0) - Number(b.acknowledgements.length > 0),
  );
  return <div className="space-y-2.5">{sorted.map((d) => <DocCard key={d.id} doc={d} />)}</div>;
}

function DocCard({ doc }: { doc: MyAckDoc }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const ackedAt = doc.acknowledgements[0]?.acknowledgedAt ?? null;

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
    <div className={`${LOOK_CARD} p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-[10px] bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
            <FileText className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="break-words text-[14px] font-semibold text-foreground">{doc.title}</span>
              <span className="text-meta text-muted-foreground">v{doc.version}</span>
              {!ackedAt && <StatusPill label="Please acknowledge" hue="amber" size="xs" />}
            </div>
            <div className="mt-0.5 text-detail text-muted-foreground">
              {doc.category?.name ?? "Uncategorised"}
              {doc.expiryDate ? ` · valid till ${formatDate(doc.expiryDate)}` : ""}
              {ackedAt ? ` · acknowledged ${formatDate(ackedAt)}` : ""}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {doc.fileUrl && (
            <a href={doc.fileUrl} target="_blank" rel="noopener noreferrer" className={LOOK_BUTTON}>
              <ExternalLink className="size-3.5 text-primary" aria-hidden /> Open
            </a>
          )}
          {ackedAt ? (
            <span className="inline-flex items-center gap-1 text-body font-medium text-success"><CheckCheck className="size-4" /> Acknowledged</span>
          ) : (
            <button type="button" className={LOOK_BUTTON_MAIN} disabled={busy} onClick={ack}>
              {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />} Acknowledge
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
