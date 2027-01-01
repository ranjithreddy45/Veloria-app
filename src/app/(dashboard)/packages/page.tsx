import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, PackageIcon } from "lucide-react";

import { getPackages } from "@/actions/package.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { EmptyState } from "@/components/ui/empty-state";
import { PackagesCatalog } from "./_components/packages-catalog";
import { LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";
import { LOOK_CARDS_INSIDE } from "@/app/(dashboard)/quotations/_components/look-cards";

export const metadata: Metadata = { title: "Event Packages" };

// ============================================================
// Packages List Page
// ============================================================

export default async function PackagesPage() {
  const result = await getPackages();

  const packages = result.success ? result.data.data : [];

  return (
    <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
      <PageHeader
        title="Packages"
        help={<PageHelp id="packages" />}
        description="Compare event packages and tiers by occasion and base price."
      >
        <Link
          href="/packages/new"
          className={`${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`}
        >
          <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
          Add package
        </Link>
      </PageHeader>

      {packages.length === 0 ? (
        <div className={`${LOOK_CARD} overflow-hidden`}>
          <EmptyState
            icon={<PackageIcon className="size-5" />}
            title="No packages yet"
            description="A package is a ready-made set of items with one base price, used in quotations. Create the first one to start."
            action={
              <Link
                href="/packages/new"
                className={`${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`}
              >
                <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
                Create package
              </Link>
            }
          />
        </div>
      ) : (
        <PackagesCatalog packages={packages} />
      )}
    </div>
  );
}
