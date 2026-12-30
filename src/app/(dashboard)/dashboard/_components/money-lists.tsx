import Link from "next/link";
import { ArrowRight, ChevronRight, CircleCheckBig, FileCheck2, ReceiptText } from "lucide-react";
import type { DashboardFullData } from "@/actions/dashboard-full.actions";
import type { CollectionsData } from "@/lib/finance/collections.server";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { formatINR } from "@/lib/utils";
import { MaybeLink, Sheet, TEXT_LINK } from "./parts";

const ROW = "-mx-2 flex min-h-[62px] items-center gap-3.5 rounded-xl px-2 py-2 transition-colors hover:bg-muted/60";
const SHOWN = 6;

function AllClear({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-body text-muted-foreground">
      <CircleCheckBig className="size-7 text-emerald-600 dark:text-emerald-300" aria-hidden />
      {children}
    </div>
  );
}

/** Payments past their due day, longest late first (the Collections page's own list). */
export function OverdueCard({ collections }: { collections: CollectionsData }) {
  const rows = collections.overdue;
  return (
    <Sheet id="overdue" title="Overdue payments" aside={rows.length > 0 && <Link href="/collections#overdue" className={TEXT_LINK}>All {rows.length}<ArrowRight className="size-4" aria-hidden /></Link>}>
      {rows.length === 0 ? (
        <AllClear>No payment is late.</AllClear>
      ) : (
        <ul className="mt-2 flex flex-col divide-y divide-border">
          {rows.slice(0, SHOWN).map((r) => (
            <li key={`${r.invoiceId}-${r.dueKey}-${r.step}`}>
              <MaybeLink href={`/invoices/${r.invoiceId}`} className={ROW}>
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 text-rose-700 dark:text-rose-300" aria-hidden><ReceiptText className="size-[19px]" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-copy font-semibold text-foreground">{maskPhoneName(r.customer ?? r.invoiceNumber)}</span>
                  <span className="numeric block truncate text-body text-muted-foreground">{r.step} · {r.daysOverdue} {r.daysOverdue === 1 ? "day" : "days"} late</span>
                </span>
                <span className="numeric shrink-0 text-copy font-bold text-foreground">{formatINR(Math.round(r.unpaid))}</span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </MaybeLink>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

/** Receipts customers uploaded that nobody has checked yet. */
export function ProofsCard({ proofs, canOpen }: { proofs: DashboardFullData["pendingPaymentProofs"]; canOpen: boolean }) {
  return (
    <Sheet id="proofs" title="Payment proofs to check" aside={canOpen && proofs.length > 0 && <Link href="/payments" className={TEXT_LINK}>Payments<ArrowRight className="size-4" aria-hidden /></Link>}>
      {proofs.length === 0 ? (
        <AllClear>Every payment proof has been checked.</AllClear>
      ) : (
        <ul className="mt-2 flex flex-col divide-y divide-border">
          {proofs.map((p) => (
            <li key={p.id}>
              <MaybeLink href={canOpen ? "/payments" : null} className={ROW}>
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" aria-hidden><FileCheck2 className="size-[19px]" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-copy font-semibold text-foreground">{maskPhoneName(p.clientName)}</span>
                  <span className="block truncate text-body text-muted-foreground">{p.uploadedAgo}</span>
                </span>
                <span className="numeric shrink-0 text-copy font-bold text-foreground">{formatINR(Math.round(p.amount))}</span>
                {canOpen && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
              </MaybeLink>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
