import type { Metadata } from "next";
import Link from "next/link";
import { format } from "date-fns";
import { PlusIcon, MailIcon } from "lucide-react";

import { getEmailTemplates } from "@/actions/email-template.actions";
import { LOOK_BUTTON_MAIN, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { RowOpen } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { istWallClock } from "@/lib/india-time";
import { DeleteTemplateButton } from "./_components/delete-template-button";

export const metadata: Metadata = {
  title: "Email Templates",
};

// ============================================================
// Email Templates List Page
// ============================================================

export default async function EmailTemplatesPage() {
  const result = await getEmailTemplates();
  const templates = result.success ? result.data ?? [] : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Email Templates"
        help={<PageHelp id="email-templates" />}
        description="Edit reusable messages and preview customer-specific values."
      >
        <Link href="/settings/email-templates/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New template
        </Link>
      </PageHeader>

      {templates.length === 0 ? (
        <SectionCard>
          <EmptyState
            icon={<MailIcon />}
            title="No templates yet"
            description="Write a message once, with placeholders for the customer's details, and reuse it in campaigns and notifications."
            action={
              <Button asChild variant="outline">
                <Link href="/settings/email-templates/new">
                  <PlusIcon className="mr-2 size-4" />
                  Create template
                </Link>
              </Button>
            }
          />
        </SectionCard>
      ) : (
        <SectionCard
          title="Email Templates"
          action={
            <span className="text-[12.5px] text-muted-foreground">
              {templates.length} {templates.length === 1 ? "template" : "templates"}
            </span>
          }
          flush
        >
          <ul>
            {templates.map((template) => (
              <li key={template.id} className="flex items-center gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 transition-colors first:border-t-0 hover:bg-[color:var(--look-hover,transparent)] sm:px-[22px]">
                <IconTile tone="pink" className="max-sm:hidden">
                  <MailIcon />
                </IconTile>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/settings/email-templates/${template.id}/edit`}
                    className={`${LOOK_ROW_NAME} break-words outline-none hover:text-primary focus-visible:underline sm:truncate`}
                  >
                    {template.name}
                  </Link>
                  <span className={`${LOOK_ROW_SUB} break-words sm:truncate`}>
                    {template.category ? `${template.category} · ` : ""}
                    {template.subject}
                    {/* On a phone the date column is folded into this line. */}
                    <span className="sm:hidden"> · {format(istWallClock(template.createdAt), "dd MMM yyyy")}</span>
                  </span>
                </div>
                <span className="hidden shrink-0 text-[12.5px] text-muted-foreground sm:block">
                  {format(istWallClock(template.createdAt), "dd MMM yyyy")}
                </span>
                <Badge variant={template.isActive ? "teal" : "grey"} dot className="shrink-0">
                  {template.isActive ? "Active" : "Inactive"}
                </Badge>
                <DeleteTemplateButton templateId={template.id} templateName={template.name} />
                <RowOpen href={`/settings/email-templates/${template.id}/edit`} label={`Edit ${template.name}`} />
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
    </div>
  );
}
