import type { Metadata } from "next";
import { BookOpenIcon, DownloadIcon } from "lucide-react";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { getHandbookMeta } from "@/actions/handbook.actions";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/list-card";
import { INDIA_TZ } from "@/lib/india-time";
import { HandbookAdmin } from "./_components/handbook-admin";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Employee Handbook" };

// ============================================================
// Employee Handbook — readable by EVERY staff member (route override in
// permissions.ts maps /people/handbook to dashboard:read, ahead of the
// hr:read gate on /people). The PDF itself is an HR-managed document: HR
// (hr:write) uploads, replaces or removes it right here; it is stored in the
// database and streamed by /api/hr/handbook.
// ============================================================

const HANDBOOK_URL = "/api/hr/handbook";

export default async function EmployeeHandbookPage() {
  const [session, meta] = await Promise.all([auth(), getHandbookMeta()]);
  const canManage =
    !!session?.user?.role && hasPermission(session.user.role, "hr:write");
  const doc = meta.success ? meta.data : null;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={BookOpenIcon}
        accent="brand"
        title="Employee Handbook"
        description="Read the handbook here, or download a copy to keep or print. Issued by Human Resources."
      >
        {doc && (
          <a href={HANDBOOK_URL} download={doc.fileName} className={LOOK_BUTTON_MAIN}>
            <DownloadIcon className="size-4" aria-hidden />
            Download PDF
          </a>
        )}
        {canManage && <HandbookAdmin hasHandbook={!!doc} />}
      </PageHeader>

      {doc ? (
        <SectionCard
          title={doc.name}
          action={
            <span className="text-[12.5px] text-muted-foreground">
              Human Resources · Updated {new Date(doc.updatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: INDIA_TZ })}
            </span>
          }
          flush
        >
          <p className="border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3.5 text-[13px] leading-[1.5] text-muted-foreground sm:px-[22px]">
            This handbook is a plain-language summary. The complete and binding
            rules are in the HR Policy Manual, available from Human Resources.
            Kannada and Hindi editions are available — ask HR for the version you
            want.
          </p>

          {/* Inline viewer — object with open-in-new-tab fallback; the download
              button above always works even where inline rendering isn't
              available (iOS). */}
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            <object
              data={HANDBOOK_URL}
              type="application/pdf"
              className="block h-[75vh] min-h-[480px] w-full"
              aria-label="Employee Handbook PDF"
            >
              <div className="flex h-[40vh] flex-col items-center justify-center gap-3 p-8 text-center">
                <p className="text-body text-muted-foreground">
                  Your browser can&rsquo;t display the PDF inline.
                </p>
                <a href={HANDBOOK_URL} target="_blank" rel="noopener noreferrer" className={LOOK_BUTTON}>
                  Open the handbook in a new tab
                </a>
              </div>
            </object>
          </div>
        </SectionCard>
      ) : (
        <div className={LOOK_CARD}>
        <EmptyState
          icon={<BookOpenIcon className="size-5" />}
          title="No handbook is published"
          description={
            canManage
              ? "Upload the PDF above to publish it for every staff member."
              : "Human Resources has not published a handbook yet. Check back soon, or ask HR."
          }
        />
        </div>
      )}
    </div>
  );
}
