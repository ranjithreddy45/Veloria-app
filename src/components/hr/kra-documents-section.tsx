import { KraDocumentsPanel } from "@/components/hr/kra-documents-panel";
import { KraEmployeePicker } from "@/components/hr/kra-employee-picker";
import { listKraDocumentEmployees, listKraDocuments } from "@/actions/hr-kra-doc.actions";

// ============================================================
// KRA documents with the upload form, on the KRA Scorecards page: HR picks
// the employee right there and uploads (owner, 17 Dec 2026: "upload field,
// not a link"). Who appears in the picker and who may upload is the same
// rule as My KRA (lib/hr/kra-documents.ts). Renders nothing for a login that
// isn't linked to an employee record.
// ============================================================

export async function KraDocumentsSection({
  wanted,
  basePath,
  defaultPeriod,
}: {
  /** ?employee= from the URL. */
  wanted?: string;
  /** Page the picker reloads. */
  basePath: string;
  defaultPeriod?: string;
}) {
  const list = await listKraDocumentEmployees();
  if (!list.success || list.data.length === 0) return null;
  const employees = list.data;

  // HR lands on the first person they can upload for; everyone else on themselves.
  const selected =
    employees.find((e) => e.id === wanted) ??
    (employees.length > 1 ? employees.find((e) => !e.isSelf) : undefined) ??
    employees.find((e) => e.isSelf) ??
    employees[0];
  const docs = await listKraDocuments(selected.id);
  if (!docs.success) return null;

  return (
    <section id="kra-documents" className="flex scroll-mt-24 flex-col gap-3">
      {employees.length > 1 && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-muted-foreground">Upload KRA documents for</span>
          <KraEmployeePicker employees={employees} value={selected.id} basePath={basePath} />
        </div>
      )}
      <KraDocumentsPanel
        key={selected.id}
        employeeId={selected.id}
        employeeName={docs.data.employeeName}
        rows={docs.data.rows}
        canUpload={docs.data.canUpload}
        isSelf={docs.data.isSelf}
        defaultPeriod={defaultPeriod}
      />
    </section>
  );
}
