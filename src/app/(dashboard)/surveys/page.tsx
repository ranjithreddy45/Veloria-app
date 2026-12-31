import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { getSurveys } from "@/actions/survey.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { SurveysTable } from "./_components/surveys-table";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Surveys & Feedback" };

// ============================================================
// Surveys List Page
// ============================================================

export default async function SurveysPage() {
  const result = await getSurveys();

  const surveys = result.success ? result.data : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Surveys & feedback"
        help={<PageHelp id="surveys" />}
        description="Create surveys to collect feedback from your clients."
      >
        <Link href="/surveys/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
          New survey
        </Link>
      </PageHeader>
      <SurveysTable data={surveys} />
    </div>
  );
}
