import type { Metadata } from "next";
import Link from "next/link";
import { ShieldQuestion } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { listIntegrityFlags } from "@/actions/hr-ops-integrity.actions";
import { auth } from "@/../auth";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { crmAccessFrom } from "@/lib/hr-ops/scorecard-links";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { PAGE_TABS } from "../_components/numbers-tabs";
import { FlagList, RunScanButton } from "./_components/flag-list";
import { LOOK_BUTTON_MAIN, LOOK_TAB, LOOK_TAB_OFF, LOOK_TAB_ON } from "@/lib/ui/workspace-look";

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
        <PageHeader title="Integrity review" description="Look at records that seem unusual and confirm the facts before taking them further." />
        <EmptyState icon={<ShieldQuestion className="size-6" />} title="These checks are switched off" description={isAdmin ? "Switch them on in HR settings." : "Management hasn't switched this on yet."} action={isAdmin ? <Link href="/hr-ops/settings" className={LOOK_BUTTON_MAIN}>HR settings</Link> : undefined} />
      </div>
    );
  }
  const sp = await searchParams;
  // ?flag=: that flag, whatever its status (A5); otherwise the tab.
  const focus = sp.flag && !sp.status ? sp.flag : null;
  const status = sp.status === "CLOSED" ? "CLOSED" : sp.status === "ALL" || focus ? undefined : "OPEN";
  const [r, session] = await Promise.all([listIntegrityFlags(focus ? { flagId: focus } : { status }), auth()]);
  const tab = (key: string, label: string) => (
    <Link href={`/hr-ops/integrity?status=${key}`} aria-current={!focus && (status ?? "ALL") === key ? "page" : undefined} className={`${LOOK_TAB} ${!focus && (status ?? "ALL") === key ? LOOK_TAB_ON : LOOK_TAB_OFF}`}>{label}</Link>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="Integrity review" description="Look at records that seem unusual and confirm the facts. It is not an accusation: only a confirmed check can change a score." actions={isAdmin ? <RunScanButton /> : undefined} />
      <nav aria-label="Which items" className={PAGE_TABS}>{tab("OPEN", "To look at")}{tab("CLOSED", "Looked at")}{tab("ALL", "All")}</nav>
      {!r.success ? (
        <EmptyState tone="warning" title="Couldn't load this list" description={r.error} />
      ) : !r.data.length ? (
        status === "OPEN"
          ? <EmptyState icon={<ShieldQuestion className="size-6" />} tone="success" title="Nothing to double-check 🎉" description="The checks run every day. Anything unusual shows up here." />
          : <EmptyState icon={<ShieldQuestion className="size-6" />} title="Nothing in this list yet" description="Items appear here once someone has looked at them." />
      ) : (
        <FlagList flags={r.data} focus={sp.flag ?? null} crm={crmAccessFrom(session)} />
      )}
    </div>
  );
}
