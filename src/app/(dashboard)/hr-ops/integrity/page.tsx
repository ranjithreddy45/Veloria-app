import type { Metadata } from "next";
import Link from "next/link";
import { ShieldQuestion } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { listIntegrityFlags } from "@/actions/hr-ops-integrity.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { FlagList, RunScanButton } from "./_components/flag-list";

export const metadata: Metadata = { title: "Integrity review" };

// ============================================================
// Integrity flags (spec 9): patterns worth a look, never accusations. The
// person concerned can explain; management reviews (never their own). Only a
// confirmed flag can change a score.
// ============================================================

export default async function IntegrityPage({ searchParams }: { searchParams: Promise<{ status?: string; flag?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  if (!(await isHrOpsFlagOn("integrity"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="Integrity review" />
        <EmptyState icon={<ShieldQuestion className="size-6" />} title="Integrity checks are switched off" description={isAdmin ? "Switch them on in HR-ops settings." : "Management hasn't switched this on yet."} action={isAdmin ? <Button asChild size="sm"><Link href="/hr-ops/settings">HR-ops settings</Link></Button> : undefined} />
      </div>
    );
  }
  const sp = await searchParams;
  // ?flag=: that flag, whatever its status (A5); otherwise the tab.
  const focus = sp.flag && !sp.status ? sp.flag : null;
  const status = sp.status === "CLOSED" ? "CLOSED" : sp.status === "ALL" || focus ? undefined : "OPEN";
  const r = await listIntegrityFlags(focus ? { flagId: focus } : { status });
  const tab = (key: string, label: string) => (
    <Link href={`/hr-ops/integrity?status=${key}`} className={`rounded-lg border px-3 py-1.5 text-detail ${!focus && (status ?? "ALL") === key ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}>{label}</Link>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="Integrity review" description="Patterns in the records that need a human look. A flag is not a finding: only a confirmed review can change a score." actions={isAdmin ? <RunScanButton /> : undefined} />
      <div className="flex flex-wrap gap-2">{tab("OPEN", "Needs review")}{tab("CLOSED", "Reviewed")}{tab("ALL", "All")}</div>
      {!r.success ? (
        <EmptyState tone="warning" title="Not available" description={r.error} />
      ) : !r.data.length ? (
        <EmptyState icon={<ShieldQuestion className="size-6" />} title="Nothing here" description="No flags in this list." />
      ) : (
        <FlagList flags={r.data} focus={sp.flag ?? null} />
      )}
    </div>
  );
}
