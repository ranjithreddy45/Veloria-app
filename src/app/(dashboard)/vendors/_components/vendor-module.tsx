"use client";

import * as React from "react";
import Link from "next/link";
import { PlusIcon, TagsIcon } from "lucide-react";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  ListCard,
  ListSearch,
  ListTabsList,
  ListTabsTrigger,
  ListToolbar,
  listToolClass,
} from "@/components/ui/list-card";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { VendorsPanel } from "./vendors-panel";
import { VendorFormDialog } from "./vendor-form-dialog";
import { PackagesPanel } from "./packages-panel";
import { CategoryAdminDialog } from "./category-admin-dialog";
import type { VendorAccess } from "../_lib/vendor-access";
import { useRememberedState } from "@/hooks/use-remembered-state";

// ============================================================
// Types
// ============================================================

export type CategoryOption = { key: string; label: string };
export type VenueOption = { id: string; name: string; capacity?: number | null };

export type VendorRow = {
  id: string;
  name: string;
  categories: string[];
  category: string;
  city: string | null;
  email: string | null;
  phone: string | null;
  empanelmentStatus: string | null;
  qualityScore: number | null;
  isArchived: boolean;
  packageCount: number;
  vendorType: string | null;
  venueIds: string[];
  allVenues: boolean;
};

export type PackageCardData = {
  id: string;
  name: string;
  category: string;
  status: string;
  price: number;
  priceUnit: string;
  currency: string;
  description: string | null;
  vendor: { id: string; name: string };
  coverUrl: string | null;
  sectionCount: number;
  itemCount: number;
};

interface VendorModuleProps {
  vendors: VendorRow[];
  vendorTotal: number;
  packages: PackageCardData[];
  packageTotal: number;
  categories: CategoryOption[];
  venues: VenueOption[];
  canManageCategories: boolean;
  /** Which catalogue writes this user may make — hides buttons that would be refused. */
  access: VendorAccess;
}

// ============================================================
// VendorModule
// ============================================================

export function VendorModule({
  vendors,
  vendorTotal,
  packages,
  packageTotal,
  categories,
  venues,
  canManageCategories,
  access,
}: VendorModuleProps) {
  const [activeTab, setActiveTab] = useRememberedState("vendor-module:tab", "vendors", {
    accept: (v) => v === "vendors" || v === "packages",
  });
  const [search, setSearch] = useRememberedState("vendor-module:search", "");
  const [category, setCategory] = useRememberedState("vendor-module:category", "all", {
    accept: (v) => v === "all" || categories.some((c) => c.key === v),
  });

  const handleTabChange = (val: string) => {
    setActiveTab(val);
    setSearch("");
    setCategory("all");
  };

  return (
    <Tabs value={activeTab} onValueChange={handleTabChange} className="gap-0">
      <ListCard>
        {/* Tabs: plain words, count beside the word */}
        <ListTabsList aria-label="Vendors and packages">
          <ListTabsTrigger value="vendors" count={vendorTotal}>
            Vendors
          </ListTabsTrigger>
          <ListTabsTrigger value="packages" count={packageTotal}>
            Packages
          </ListTabsTrigger>
        </ListTabsList>

        {/* Search, then the category filter and the page's actions */}
        <ListToolbar
          end={
            <>
              {canManageCategories && (
                <CategoryAdminDialog
                  trigger={
                    <button type="button" className={listToolClass()}>
                      <TagsIcon className="size-4 text-violet-600 dark:text-violet-400" />
                      Categories
                    </button>
                  }
                />
              )}

              {!access.canCreate ? null : activeTab === "vendors" ? (
                <VendorFormDialog
                  categories={categories}
                  venues={venues}
                  trigger={
                    <button type="button" className={`${LOOK_BUTTON_MAIN} md:h-[38px]`}>
                      <PlusIcon className="size-4" strokeWidth={2.5} />
                      Add vendor
                    </button>
                  }
                />
              ) : (
                <Link href="/vendors/packages/new" className={`${LOOK_BUTTON_MAIN} md:h-[38px]`}>
                  <PlusIcon className="size-4" strokeWidth={2.5} />
                  Create package
                </Link>
              )}
            </>
          }
        >
          <ListSearch
            placeholder={activeTab === "vendors" ? "Search vendors" : "Search packages"}
            aria-label={activeTab === "vendors" ? "Search vendors" : "Search packages"}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger
              aria-label="Category"
              className={listToolClass(category !== "all", "w-auto min-w-36 justify-between data-[size=default]:h-10 md:data-[size=default]:h-[38px]")}
            >
              <SelectValue placeholder="All categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c.key} value={c.key}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </ListToolbar>

        <div className="border-t border-border pt-4 md:p-[18px]">
      {/* ── Vendors tab ── */}
      <TabsContent value="vendors">
        <VendorsPanel
          vendors={vendors}
          search={search}
          category={category}
          categories={categories}
          venues={venues}
          access={access}
        />
      </TabsContent>

      {/* ── Packages tab ── */}
      <TabsContent value="packages">
        <PackagesPanel
          initial={packages}
          total={packageTotal}
          search={search}
          category={category}
          vendors={vendors}
          canCreate={access.canCreate}
        />
      </TabsContent>
        </div>
      </ListCard>
    </Tabs>
  );
}
