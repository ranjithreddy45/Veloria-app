import type { Metadata } from "next";
import * as React from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { getQualityOfHire } from "@/actions/hr-ops-reviews.actions";
import type { Dimension } from "@/lib/hr-ops/quality-of-hire";
import { LOOK_TOOL, LOOK_TOOL_ON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Quality of hire" };

const DIMENSIONS: { key: Dimension; label: string }[] = [
  { key: "recruiter", label: "Recruiter" },
  { key: "department", label: "Department" },
  { key: "source", label: "Source" },
  { key: "role", label: "Role" },
];

// Spec 6.4: quality of hire by recruiter, department, source and role. Groups
// under the minimum sample are shown with their size and never ranked. Every
// number opens the people it counts.
export default async function QualityPage({ searchParams }: { searchParams: Promise<{ by?: string }> }) {
  const sp = await searchParams;
  const dim = (DIMENSIONS.find((d) => d.key === sp.by)?.key ?? "recruiter") as Dimension;
  const r = await getQualityOfHire(dim);
  return (
    <div className="space-y-6">
      <PageHeader title="Quality of hire" description="How hires are doing at day 90 and day 180, grouped. Small groups are shown but not ranked." />
      <div className="flex flex-wrap gap-2">
        {DIMENSIONS.map((d) => (
          <Link key={d.key} href={`/hr-ops/reviews/quality?by=${d.key}`} className={`${LOOK_TOOL} ${d.key === dim ? LOOK_TOOL_ON : ""}`}>By {d.label.toLowerCase()}</Link>
        ))}
      </div>
      {!r.success ? (
        <EmptyState tone="warning" title="Quality of hire isn't available to you" description={r.error} />
      ) : !r.data.groups.length ? (
        <EmptyState title="No hires to analyse yet" description="Hires appear here once an employee is created from a hiring candidate." />
      ) : (
        <div className="space-y-4">
          <p className="text-detail text-muted-foreground">{r.data.hires} hires · ranked only with at least {r.data.minSample} at day 90.</p>
          {r.data.groups.map((g) => (
            <Card key={g.key}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2 text-copy">
                  {g.label}
                  {g.rank != null ? <StatusPill label={`Rank ${g.rank}`} hue="indigo" size="xs" /> : <StatusPill label={`Sample ${g.sample} — not ranked`} hue="slate" size="xs" />}
                </CardTitle>
                {g.note && <CardDescription>{g.note}</CardDescription>}
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {g.measures.map((m) => (
                  <details key={m.key} className="rounded-lg border p-3 text-detail">
                    <summary className="cursor-pointer"><span className="text-muted-foreground">{m.label}:</span> {m.value == null ? "—" : `${m.value}%`} <span className="text-meta text-muted-foreground">({m.numerator}/{m.denominator})</span></summary>
                    <div className="mt-2 space-y-1">
                      {m.groups.map((x) => (
                        <div key={x.key}>
                          <p className="text-meta font-medium">{x.label} ({x.refs.length})</p>
                          <p className="text-meta">{x.refs.map((ref, n) => <React.Fragment key={ref.id}>{n ? ", " : ""}<Link className="hover:underline" href={`/people/${ref.id}`}>{ref.label ?? ref.id}</Link></React.Fragment>)}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

