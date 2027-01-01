import Link from "next/link";
import { PlusIcon, FileTextIcon } from "lucide-react";
import { getContractTemplates } from "@/actions/contract.actions";
import { LOOK_BUTTON_MAIN, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { RowOpen } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { DeleteTemplateButton } from "./_components/delete-template-button";

export const metadata = {
  title: "Contract Templates",
};

export default async function ContractTemplatesPage() {
  const result = await getContractTemplates();
  const templates = result.success ? result.data ?? [] : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Contract Templates"
        help={<PageHelp id="contract-templates" />}
        description="Edit agreements with placeholders and preview a completed example."
      >
        <Link href="/settings/contract-templates/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New template
        </Link>
      </PageHeader>

      {templates.length === 0 ? (
        <SectionCard>
          <EmptyState
            icon={<FileTextIcon />}
            title="No templates yet"
            description="Write an agreement once, with placeholders for the customer, venue and date, and reuse it for every contract."
            action={
              <Button asChild variant="outline">
                <Link href="/settings/contract-templates/new">
                  <PlusIcon className="mr-2 size-4" />
                  Create template
                </Link>
              </Button>
            }
          />
        </SectionCard>
      ) : (
        <SectionCard
          title="Contract Templates"
          action={
            <span className="text-[12.5px] text-muted-foreground">
              {templates.length} {templates.length === 1 ? "template" : "templates"}
            </span>
          }
          flush
        >
          <ul>
            {templates.map((template) => {
              const used = template._count?.contracts ?? 0;
              return (
                <li key={template.id} className="flex items-center gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 transition-colors first:border-t-0 hover:bg-[color:var(--look-hover,transparent)] sm:px-[22px]">
                  <IconTile tone="pink" className="max-sm:hidden">
                    <FileTextIcon />
                  </IconTile>
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/settings/contract-templates/${template.id}/edit`}
                      className={`${LOOK_ROW_NAME} break-words outline-none hover:text-primary focus-visible:underline sm:truncate`}
                    >
                      {template.name}
                    </Link>
                    <span className={`${LOOK_ROW_SUB} break-words sm:truncate`}>
                      {template.category ? `${template.category} · ` : ""}
                      {used} {used === 1 ? "contract" : "contracts"}
                      {template.description ? ` · ${template.description}` : ""}
                    </span>
                    {template.variables.length > 0 && (
                      <span className="mt-1.5 flex flex-wrap gap-1.5">
                        {template.variables.slice(0, 4).map((v: string) => (
                          <Badge key={v} variant="grey" className="font-mono">
                            {`{{${v}}}`}
                          </Badge>
                        ))}
                        {template.variables.length > 4 && (
                          <Badge variant="grey">+{template.variables.length - 4} more</Badge>
                        )}
                      </span>
                    )}
                  </div>
                  <Badge variant={template.isActive ? "teal" : "grey"} dot className="shrink-0">
                    {template.isActive ? "Active" : "Inactive"}
                  </Badge>
                  <DeleteTemplateButton id={template.id} name={template.name} />
                  <RowOpen
                    href={`/settings/contract-templates/${template.id}/edit`}
                    label={`Edit ${template.name}`}
                  />
                </li>
              );
            })}
          </ul>
        </SectionCard>
      )}
    </div>
  );
}
