import Link from "next/link";
import type React from "react";
import { BarChart3 as BarChart3Icon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

// ============================================================
// The BD dashboard's heading (page.tsx): the app's page heading with the
// period and employee filters and the "Full reports" link on its right.
// ------------------------------------------------------------
// /bd/dashboard has no loading.tsx of its own (a new route loading boundary
// trips a Next.js router race; see src/app/route-loading-boundaries.test.ts),
// so while the analytics load it shows the generic (dashboard)/loading.tsx
// skeleton, which is not drawn from this header.
// ============================================================

export function BdDashboardHeader({
  eyebrow,
  children,
}: {
  /** The period on show ("Dec 2026"). */
  eyebrow?: React.ReactNode;
  /** The filters, shown before the "Full reports" link. */
  children?: React.ReactNode;
}) {
  return (
    <PageHeader
      eyebrow={eyebrow}
      title="BD CRM dashboard"
      description="Compare acquisition activity, conversion and wins by executive."
    >
      {children}
      <Link href="/bd/reports" className={LOOK_BUTTON}>
        <BarChart3Icon className="size-4 text-primary" aria-hidden />
        Full reports
      </Link>
    </PageHeader>
  );
}
