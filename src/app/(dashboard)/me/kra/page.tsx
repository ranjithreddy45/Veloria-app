import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UserX } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { LOOK_CARD, LOOK_LABEL } from "@/lib/ui/workspace-look";
import { KraDocumentsPanel } from "@/components/hr/kra-documents-panel";
import { listKraDocumentEmployees, listKraDocuments } from "@/actions/hr-kra-doc.actions";
import { KraEmployeePicker } from "@/components/hr/kra-employee-picker";

export const metadata: Metadata = { title: "My KRA" };

// ============================================================
// My KRA — KRA documents in an employee's account.
// Under /me (not /people, which is hr:read-gated) so every employee reaches
// their own. HR and KRA managers can switch to any employee, a reporting
// manager to their direct reports. Access: lib/hr/kra-documents.ts.
// ============================================================

export default async function MyKraPage({ searchParams }: { searchParams: Promise<{ employee?: string }> }) {
  const { employee: wanted } = await searchParams;
  const list = await listKraDocumentEmployees();
  if (!list.success) notFound();
  const employees = list.data;

  const header = (
    <PageHeader
      title="My KRA"
      description="Your Key Result Areas: the KRA sheet from HR or your manager, and the documents that support it."
    />
  );

  if (employees.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<UserX />}
            title="Your login isn't linked to an employee record yet"
            description="Ask HR to link your account. Your KRA documents will show here after that."
          />
        </div>
      </div>
    );
  }

  const selected =
    employees.find((e) => e.id === wanted) ?? employees.find((e) => e.isSelf) ?? employees[0];
  const docs = await listKraDocuments(selected.id);

  return (
    <div className="space-y-6">
      {header}
      {employees.length > 1 && (
        <div className="flex flex-wrap items-center gap-3">
          <span className={LOOK_LABEL}>Showing</span>
          <KraEmployeePicker employees={employees} value={selected.id} />
        </div>
      )}
      {docs.success ? (
        <KraDocumentsPanel
          // A new employee gets a fresh form: a half-filled upload must not carry over.
          key={selected.id}
          employeeId={selected.id}
          employeeName={docs.data.employeeName}
          rows={docs.data.rows}
          canUpload={docs.data.canUpload}
          isSelf={docs.data.isSelf}
        />
      ) : (
        <div className={LOOK_CARD}>
          <EmptyState icon={<UserX />} title="Not available" description={docs.error} />
        </div>
      )}
    </div>
  );
}
