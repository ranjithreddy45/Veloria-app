import type { Metadata } from "next";
import { getTaskTemplates } from "@/actions/task.actions";
import { PageHelp } from "@/lib/page-help";
import { TemplateList } from "./_components/template-list";

export const metadata: Metadata = { title: "Task templates" };

// ============================================================
// Task Templates Page
// ============================================================

export default async function TaskTemplatesPage() {
  const result = await getTaskTemplates();
  const templates = result.success ? result.data : [];

  return (
    // TemplateList draws the page heading too, so its "Create template" button sits beside the title.
    <TemplateList templates={templates} help={<PageHelp id="task-templates" />} />
  );
}
