import Link from "next/link";
import { auth } from "@/../auth";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/layout/page-header";
import { LEAD_SOURCE_LABELS } from "@/lib/constants";
import { formatIstDay } from "@/lib/home/ist";
import { TALKED_SECONDS } from "@/lib/sales-ops/board.server";
import { deletedToReview, type DeletedLead } from "@/lib/sales-ops/deletions.server";
import { DELETE_REASONS, reasonLabel } from "@/lib/sales-ops/rules";
import { salesGate } from "../_components/gate";
import { ReviewList, type ReviewRow } from "./review-list";

export const metadata = { title: "Deleted leads to review · Veloria Grand" };
export const dynamic = "force-dynamic";

const PER_PAGE = 50;
const VIEWS: { key: string; label: string; has: (d: DeletedLead) => boolean }[] = [
  { key: "talked", label: "Talked 2 minutes or more", has: (d) => !d.hasOther && d.longestCall >= TALKED_SECONDS },
  { key: "short", label: "Shorter or no call", has: (d) => !d.hasOther && d.longestCall < TALKED_SECONDS },
  { key: "other", label: "Has another lead", has: (d) => d.hasOther },
];

const talk = (s: number) => (s <= 0 ? "No call" : s < 60 ? `${s} sec call` : `${Math.round(s / 60)} min call`);

export default async function DeletedLeadsPage({ searchParams }: { searchParams: Promise<{ view?: string; by?: string; page?: string }> }) {
  const no = await salesGate();
  if (no) return no;
  const [q, me, all] = await Promise.all([searchParams, auth(), deletedToReview()]);
  const people = [...new Map(all.map((d) => [d.deletedById ?? "none", d.deletedByName ?? "Not recorded"]))];
  const by = people.some(([id]) => id === q.by) ? q.by : undefined;
  const mine = by ? all.filter((d) => (d.deletedById ?? "none") === by) : all;
  const view = VIEWS.find((v) => v.key === q.view) ?? VIEWS.find((v) => mine.some(v.has)) ?? VIEWS[0];
  const rows = mine.filter(view.has);
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(String(q.page ?? "1"), 10) || 1));
  const href = (p: { view?: string; by?: string; page?: number }) => {
    const s = new URLSearchParams();
    const next = { view: view.key, by, ...p };
    if (next.view) s.set("view", next.view);
    if (next.by) s.set("by", next.by);
    if (p.page && p.page > 1) s.set("page", String(p.page));
    return `/sales/accountability/deleted?${s}`;
  };

  const shown: ReviewRow[] = rows.slice((page - 1) * PER_PAGE, page * PER_PAGE).map((d) => ({
    id: d.id,
    customer: d.customer,
    line: [d.phone, LEAD_SOURCE_LABELS[d.source as keyof typeof LEAD_SOURCE_LABELS] ?? d.source, talk(d.longestCall), d.ownerName && `owner ${d.ownerName}`, d.eventDate && `event ${formatIstDay(d.eventDate)}`].filter(Boolean).join(" · "),
    deleted: `Deleted ${formatIstDay(d.deletedAt)} by ${d.deletedByName ?? "someone not recorded"}: ${d.reason ? reasonLabel(DELETE_REASONS, d.reason) : "no reason recorded"}${d.note ? `. ${d.note}` : ""}`,
    own: d.deletedById !== null && d.deletedById === me?.user?.id,
  }));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Deleted leads to review"
        description="Bring a lead back, or agree that it stays deleted. A lead is erased for good 30 days after somebody agrees, never before."
        actions={
          <Button variant="outline" asChild>
            <Link href="/sales/accountability">Back to accountability</Link>
          </Button>
        }
      />
      <nav aria-label="Which leads" className="flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <Button key={v.key} size="sm" variant={v.key === view.key ? "default" : "outline"} asChild>
            <Link href={href({ view: v.key })} aria-current={v.key === view.key ? "page" : undefined}>
              {v.label} <span className="tabular-nums opacity-80">{mine.filter(v.has).length}</span>
            </Link>
          </Button>
        ))}
      </nav>
      {people.length > 1 && (
        <nav aria-label="Deleted by" className="flex flex-wrap items-center gap-2 text-body">
          <span className="text-muted-foreground">Deleted by</span>
          {[["", "Everyone"] as const, ...people].map(([id, name]) => (
            <Button key={id || "all"} size="sm" variant={(by ?? "") === id ? "secondary" : "ghost"} asChild>
              <Link href={href({ by: id || undefined })} aria-current={(by ?? "") === id ? "page" : undefined}>
                {name}
              </Link>
            </Button>
          ))}
        </nav>
      )}
      <ReviewList key={`${view.key}-${by}-${page}-${shown[0]?.id}`} rows={shown} />
      {pages > 1 && (
        <div className="flex items-center justify-between text-body">
          {page > 1 ? <Link className="text-primary underline-offset-4 hover:underline" href={href({ page: page - 1 })}>Previous</Link> : <span />}
          <span className="text-muted-foreground">Page {page} of {pages}</span>
          {page < pages ? <Link className="text-primary underline-offset-4 hover:underline" href={href({ page: page + 1 })}>Next</Link> : <span />}
        </div>
      )}
    </div>
  );
}
