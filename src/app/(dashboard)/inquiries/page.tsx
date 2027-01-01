import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRightIcon, InboxIcon } from "lucide-react";

import { getInquiries } from "@/actions/widget.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/list-card";
import { LOOK_LINK } from "@/lib/ui/workspace-look";
import { InquiryTable } from "@/components/widget/inquiry-table";

export const metadata: Metadata = { title: "Widget Inquiries" };

// ============================================================
// Widget Inquiries Dashboard Page
// ============================================================

export default async function InquiriesPage() {
  const result = await getInquiries();

  const inquiries = result.success ? result.data.data : [];

  const total = inquiries.length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Web Inquiries"
        help={<PageHelp id="inquiries" />}
        description="Turn booking widget submissions into contacts and assigned leads."
        actions={
          <Link href="/leads" className={`${LOOK_LINK} min-h-10 text-[13.5px]`}>
            View leads
            <ArrowRightIcon className="size-4" aria-hidden />
          </Link>
        }
      />

      {total === 0 ? (
        <SectionCard>
          <EmptyState
            icon={<InboxIcon className="size-6" />}
            title="No inquiries yet"
            description="Enquiries from the booking widget and the web forms land here on their own. Open each one to create a contact and a lead."
          />
        </SectionCard>
      ) : (
        // The three counts (all, not processed yet, processed) are the tabs of the list.
        <InquiryTable data={inquiries} />
      )}
    </div>
  );
}
