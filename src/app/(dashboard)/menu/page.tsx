import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { getMenuItems } from "@/actions/menu.actions";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { PageHelp } from "@/lib/page-help";
import { MenuItemsTable } from "./_components/menu-items-table";

export const metadata: Metadata = { title: "Menu Items" };

// ============================================================
// Menu Items List Page
// ============================================================

export default async function MenuPage() {
  const result = await getMenuItems();

  const items = result.success ? result.data.data : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Menu"
        help={<PageHelp id="menu" />}
        description="Filter catering items by course, cuisine, dietary tags and cost per head."
      >
        <Link href="/menu/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
          Add dish
        </Link>
      </PageHeader>
      <MenuItemsTable data={items} />
    </div>
  );
}
