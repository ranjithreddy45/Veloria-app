"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, Check, CheckCheck, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
    <div className="surface-glass rounded-[22px] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <FileText className="mt-0.5 size-4 text-muted-foreground" />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-medium">{doc.title}</span>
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
            <Button variant="ghost" size="sm" asChild className="gap-1.5">
              <a href={doc.fileUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" /> Open</a>
            </Button>
          )}
          {ackedAt ? (
            <span className="inline-flex items-center gap-1 text-body font-medium text-success"><CheckCheck className="size-4" /> Acknowledged</span>
          ) : (
            <Button size="sm" className="gap-1.5" disabled={busy} onClick={ack}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Acknowledge
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
