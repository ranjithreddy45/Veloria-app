import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/../auth";
import { getKraScorecard } from "@/actions/kra.actions";
import { getKraTemplate } from "@/lib/kra/templates";
import { KraDetail } from "../_components/kra-detail";
import { KraDocumentsPanel } from "@/components/hr/kra-documents-panel";
import { listKraDocuments } from "@/actions/hr-kra-doc.actions";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: "KRA Scorecard" };

// Must match KRA_MANAGE_ROLES in src/actions/kra.actions.ts — the server action
// authorizes SALES_HEAD to manage scorecards, so the UI must surface the
// manager controls for it too (single source of truth for the evaluator seat).
const MANAGER_ROLES = ["SUPER_ADMIN", "ADMIN", "BD_HEAD", "SALES_HEAD", "HR_MANAGER"];

export default async function KraScorecardDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const session = await auth();
  if (!session?.user) redirect("/sign-in");

  const user = session.user as { id?: string; role?: string };
  const isManager = !!user.role && MANAGER_ROLES.includes(user.role);

  const res = await getKraScorecard(id);
  if (!res.success) notFound();

  const dto = res.data;
  const template = getKraTemplate(dto.role);
  if (!template) notFound();

  // The scorecard is keyed on the login; KRA documents on the employee record.
  // Same access rule as My KRA, so this shows only to who may see them.
  const employee = await prisma.employee.findFirst({
    where: { userId: dto.employeeId, deletedAt: null },
    select: { id: true },
  });
  const docs = employee ? await listKraDocuments(employee.id) : null;

  return (
    <div className="flex flex-col gap-5">
      <KraDetail
        scorecard={dto}
        template={template}
        isManager={isManager}
        currentUserId={user.id ?? ""}
      />
      {employee && docs?.success && (
        <KraDocumentsPanel
          employeeId={employee.id}
          employeeName={docs.data.employeeName}
          rows={docs.data.rows}
          canUpload={docs.data.canUpload}
          isSelf={docs.data.isSelf}
          defaultPeriod={dto.period}
        />
      )}
    </div>
  );
}
