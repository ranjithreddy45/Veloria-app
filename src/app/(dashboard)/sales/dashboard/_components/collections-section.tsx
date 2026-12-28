import Link from "next/link";
import { HandCoins } from "lucide-react";
import type { CollectionsData } from "@/lib/finance/collections.server";
import { AgeingBands, GroupTable, WeekStrip, ageHref, weekHref } from "@/components/finance/collections-parts";
import { Panel } from "./panel";

// ============================================================
// When the money is due and how late the late money is: the Collections
// panel's own pieces, in the viewer's own scope. The headline figures are in
// the money row above, so they are not repeated here.
// ============================================================

const PEOPLE_ROWS = 8;

export function CollectionsSection({ data, canOpenPage }: { data: CollectionsData; canOpenPage: boolean }) {
  const people = data.people.slice(0, PEOPLE_ROWS);
  return (
    <Panel
      icon={HandCoins}
      hue="cyan"
      title={data.scope === "own" ? "My collections" : "Collections"}
      note={canOpenPage ? <Link href="/collections" className="font-semibold text-primary hover:underline">See all</Link> : undefined}
      id="collections"
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <WeekStrip weeks={data.summary.weeks} hrefOf={canOpenPage ? weekHref : undefined} />
        </div>
        <div className="lg:col-span-5">
          <AgeingBands ageing={data.summary.ageing} hrefOf={canOpenPage ? ageHref : undefined} />
        </div>
      </div>
      {data.scope === "all" && (
        <div className="border-t border-border pt-3">
          <h3 className="text-body font-bold text-foreground">By salesperson</h3>
          <GroupTable rows={people} firstColumn="Salesperson" hrefOf={canOpenPage ? (r) => (r.key ? `/collections?person=${encodeURIComponent(r.key)}` : null) : undefined} />
          {data.people.length > PEOPLE_ROWS && (
            <p className="mt-2 text-meta text-muted-foreground">
              Showing {PEOPLE_ROWS} of {data.people.length}.{" "}
              {canOpenPage && <Link href="/collections" className="font-medium text-primary hover:underline">See everyone</Link>}
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}
