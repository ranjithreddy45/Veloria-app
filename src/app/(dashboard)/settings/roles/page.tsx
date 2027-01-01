import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getRolePermissionMatrix } from "@/actions/rbac.actions";
import { PageHeader } from "@/components/layout/page-header";
import { RolesPermissionsMatrix } from "./_components/roles-matrix";
import { acqMatrixForDisplay } from "@/lib/acq/rbac";
import { BD_CRM_ADMINS_ONLY } from "@/config/feature-flags";
import { SectionCard } from "@/components/ui/list-card";
import { LOOK_ROW, LOOK_THEAD_ROW } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Roles & Permissions" };

const BD_ROLE_LABELS: Record<string, string> = {
  BD_EXECUTIVE: "BD Exec",
  BD_HEAD: "BD Head",
  OPERATIONS: "Operations",
  LEGAL: "Legal",
};

export default async function RolesPage() {
  const res = await getRolePermissionMatrix();
  if (!res.success) redirect("/not-authorized");

  const bdMatrix = acqMatrixForDisplay();

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Roles & Permissions"
        description="Compare access by role and edit permissions for one module at a time. Super Admin and Admin always have full access; a change takes effect on the person's next sign-in."
      />
      <RolesPermissionsMatrix
        roles={res.data.roles}
        permissions={res.data.permissions}
        effective={res.data.effective}
      />

      {/* BD / Acquisition CRM uses a separate, code-managed access matrix. Shown
          here read-only so admins can see who has what (it isn't DB-editable). */}
      <SectionCard
        title="BD / Acquisition CRM access (code-managed)"
        description={
          <>
            BD permissions are governed in code, not via the toggles above. Super Admin &amp; Admin always have full
            BD access. This view is read-only.
            {BD_CRM_ADMINS_ONLY && (
              <span className="mt-1 block font-semibold text-foreground">
                BD CRM is open to Super Admin and Admin only. No other role can open it, and the
                &ldquo;owners&rdquo; toggles above have no effect while this is so.
              </span>
            )}
          </>
        }
        flush
      >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className={LOOK_THEAD_ROW}>
                  <th className="px-5">BD capability</th>
                  <th className="px-5">Roles with access</th>
                </tr>
              </thead>
              <tbody>
                {bdMatrix.map((row) => (
                  <tr key={row.action} className={LOOK_ROW}>
                    <td className="px-5 py-2.5 font-medium">{row.label}</td>
                    <td className="px-5 py-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {row.roles.length === 0 && <span className="text-muted-foreground text-xs">Admins only</span>}
                        {row.roles.map((r) => (
                          <span
                            key={r}
                            className="bg-muted text-foreground/80 rounded-md border px-2 py-0.5 text-xs"
                          >
                            {BD_ROLE_LABELS[r] ?? r}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
      </SectionCard>
    </div>
  );
}
