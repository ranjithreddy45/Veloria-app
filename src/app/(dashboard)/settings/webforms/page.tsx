import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { getWebforms } from "@/actions/webform.actions";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { WebformsTable } from "./_components/webforms-table";

export const metadata: Metadata = { title: "Webforms" };

// ============================================================
// Webforms List Page
// ============================================================

interface WebformListItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  fields: unknown[];
  isActive: boolean;
  createdAt: string;
  _count: { submissions: number };
}

export default async function WebformsPage() {
  const result = await getWebforms();

  const webforms = result.success
    ? (result.data.data as WebformListItem[])
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webforms"
        help={<PageHelp id="webforms" />}
        description="Create lead capture forms that can be embedded on your website."
      >
        <Link href="/settings/webforms/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New webform
        </Link>
      </PageHeader>
      <WebformsTable data={webforms} />
    </div>
  );
}
