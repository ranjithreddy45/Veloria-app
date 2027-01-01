import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getRemovedQuotations } from "@/actions/quote-removal.actions";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard, ListFooter } from "@/components/ui/list-card";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { ArchiveRestoreIcon, ArrowLeftIcon } from "lucide-react";
import { formatIstDay } from "@/lib/home/ist";
import { reasonLabel } from "@/lib/sales-ops/rules";
import { REMOVE_QUOTE_REASONS } from "@/lib/sales/quote-removal";
import { formatINR } from "@/lib/utils";
import { PutBackButton } from "./put-back-button";

export const metadata: Metadata = { title: "Removed quotations" };

export default async function RemovedQuotationsPage() {
  const res = await getRemovedQuotations();
  if (!res.success) notFound();
  const rows = res.data;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Removed quotations"
        description="Quotations Finance or an admin took off. They count nowhere. Put one back if it was removed by mistake."
        actions={
          <Link href="/quotations" className={`${LOOK_BUTTON} pointer-coarse:min-h-11`}>
            <ArrowLeftIcon className="size-4" aria-hidden />
            Back to quotations
          </Link>
        }
      />
      {rows.length === 0 ? (
        <ListCard>
          <ListBody>
            <EmptyState icon={<ArchiveRestoreIcon />} title="No quotation has been removed" description="A quotation that Finance or an admin takes off is listed here, with who removed it and why." />
          </ListBody>
        </ListCard>
      ) : (
        <ListCard>
          <ListBody className="divide-y divide-border">
            {rows.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 md:px-5">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-body font-medium">
                    <span className="numeric">{r.quoteNumber}</span>
                    {r.clientName && <span> · {r.clientName}</span>}
                    <span className="numeric text-muted-foreground"> · {formatINR(r.grandTotal)}</span>
                  </p>
                  <p className="text-detail text-muted-foreground">
                    Removed {formatIstDay(new Date(r.removedAt))} by {r.removedByName ?? "someone"}: {reasonLabel(REMOVE_QUOTE_REASONS, r.reason)}
                    {r.note && `. ${r.note}`}
                  </p>
                  {r.cancelledInvoice && <p className="text-detail text-muted-foreground">Invoice {r.cancelledInvoice} was cancelled with it.</p>}
                </div>
                <div className="flex gap-2">
                  {r.leadId && (
                    <Button size="sm" variant="ghost" asChild>
                      <Link href={`/leads/${r.leadId}`}>Open lead</Link>
                    </Button>
                  )}
                  <PutBackButton id={r.id} />
                </div>
              </div>
            ))}
          </ListBody>
          <ListFooter>
            <span className="tabular-nums">
              {rows.length.toLocaleString("en-IN")} removed quotation{rows.length === 1 ? "" : "s"}
            </span>
          </ListFooter>
        </ListCard>
      )}
    </div>
  );
}
