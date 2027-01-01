import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { CalendarDays, ChevronRight, Download, Eye, FileText, UserX } from "lucide-react";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
import { BigFigure } from "@/components/ui/bar-rows";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD, LOOK_LINE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { StatusPill } from "@/components/shared/status-pill";
import { buildPayslipMonths } from "@/lib/hr/payslip-feed";

export const metadata: Metadata = { title: "My payslips" };

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

// ============================================================
// Employee Self-Service — "My Payslips".
// ------------------------------------------------------------
// Lives outside the hr:read-gated /people tree so an ordinary employee can reach
// their own payslips. Resolves the signed-in user → their linked Employee, then
// shows, month by month, both kinds of payslip:
//   • computed by payroll — FINALISED runs only (LOCKED / PAID, never DRAFT),
//     downloaded from the branded PDF route;
//   • uploaded by HR (HrPayslipDocument) — the file itself, from
//     /api/hr/payslip-documents/[id].
// Both routes independently enforce ownership. Uploaded payslips were missing
// here entirely, so a payslip HR uploaded never reached the employee.
// ============================================================

const RULE = "border-[color:var(--look-rule,var(--border))]";

export default async function MyPayslipsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  if (!FEATURES.hrPayroll) notFound();

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) notFound();

  const employee = await prisma.employee.findFirst({
    where: { userId, deletedAt: null },
    select: { id: true, firstName: true, lastName: true, empCode: true },
  });

  const [computed, uploaded] = employee
    ? await Promise.all([
        prisma.hrPayslip.findMany({
          where: {
            employeeId: employee.id,
            run: { status: { in: ["LOCKED", "PAID"] } },
          },
          select: {
            id: true,
            net: true,
            run: { select: { fy: true, month: true, label: true, status: true } },
          },
        }),
        // Metadata only — never the file bytes.
        prisma.hrPayslipDocument.findMany({
          where: { employeeId: employee.id },
          select: { id: true, year: true, month: true, fileName: true, mimeType: true, sizeBytes: true, note: true, updatedAt: true },
        }),
      ])
    : [[], []];

  const months = buildPayslipMonths(
    computed.map((p) => ({ id: p.id, net: Number(p.net), run: p.run })),
    uploaded,
  );

  // The month on the right: the one asked for in the address, else the newest.
  const { month: wanted } = await searchParams;
  const shown = months.find((m) => m.key === wanted) ?? months[0] ?? null;
  const employeeName = employee ? [employee.firstName, employee.lastName].filter(Boolean).join(" ") : "";

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Payslips"
        description="View or download the payslip for any finalised month: made by payroll or uploaded by HR."
      >
        {employee && (
          <a href={`/api/hr/form16/${employee.id}`} target="_blank" rel="noopener noreferrer" className={LOOK_BUTTON}>
            <FileText className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden /> Download Form-16
          </a>
        )}
      </PageHeader>

      {!employee ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<UserX className="size-5" />}
            title="No employee profile linked"
            description="Your login isn't linked to an employee record yet. Please ask HR to connect your profile so your payslips can appear here."
          />
        </div>
      ) : months.length === 0 ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<FileText className="size-5" />}
            title="No payslips yet"
            description="Your payslips appear here as soon as HR uploads one or finalises (locks) a payroll run with your salary."
          />
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-5">
          <SectionCard title="Finalised months" flush>
            <nav aria-label="Payslip months" className={`border-t ${RULE}`}>
              {months.map((m) => {
                const on = m.key === shown?.key;
                return (
                  <Link
                    key={m.key}
                    href={`/me/payslips?month=${m.key}#payslip`}
                    scroll={false}
                    aria-current={on ? "true" : undefined}
                    className={`${LOOK_LINE} min-h-[52px] py-3 ${on ? "bg-accent hover:bg-accent" : ""}`}
                  >
                    <CalendarDays className={`size-[17px] shrink-0 ${on ? "text-primary" : "text-muted-foreground"}`} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={`${LOOK_ROW_NAME} truncate ${on ? "!text-primary" : ""}`}>{m.label}</span>
                      <span className={`${LOOK_ROW_SUB} truncate`}>
                        {m.computed ? `${inr.format(m.computed.net)} net${m.uploaded ? " · also uploaded by HR" : ""}` : "Uploaded by HR"}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-[#a09499]" aria-hidden />
                  </Link>
                );
              })}
            </nav>
          </SectionCard>

          {shown && (
            <SectionCard
              id="payslip"
              className="scroll-mt-24"
              title={`Payslip · ${shown.label}`}
              action={
                shown.computed ? (
                  <StatusPill
                    label={shown.computed.run.status === "PAID" ? "Paid" : "Finalised"}
                    hue={shown.computed.run.status === "PAID" ? "emerald" : "teal"}
                    size="xs"
                  />
                ) : (
                  <StatusPill label="Uploaded" hue="blue" size="xs" />
                )
              }
            >
              <div className="flex items-center gap-[11px]">
                <Face name={employeeName} seed={employee.id} />
                <div className="min-w-0">
                  <span className={`${LOOK_ROW_NAME} truncate`}>{employeeName}</span>
                  <span className={`${LOOK_ROW_SUB} numeric truncate`}>
                    {[employee.empCode, shown.computed ? `FY ${shown.computed.run.fy}` : null].filter(Boolean).join(" · ")}
                  </span>
                </div>
              </div>

              {shown.computed ? (
                <div className={`mt-5 flex flex-wrap items-end justify-between gap-3 border-t pt-5 ${RULE}`}>
                  <BigFigure value={inr.format(shown.computed.net)} caption="Net pay for the month" />
                  <p className="max-w-[34ch] text-[12.5px] leading-snug text-muted-foreground sm:text-right">
                    Earnings and deductions are listed line by line on the payslip PDF.
                  </p>
                </div>
              ) : (
                <p className={`mt-5 border-t pt-5 text-[13px] leading-[1.5] text-muted-foreground ${RULE}`}>
                  {shown.uploaded?.note || "HR uploaded this payslip as a file. Open it to see the earnings, deductions and net pay."}
                </p>
              )}
              {shown.computed && shown.uploaded?.note && (
                <p className="mt-3 text-[13px] leading-[1.5] text-muted-foreground">Note from HR: {shown.uploaded.note}</p>
              )}

              <div className="mt-5 flex flex-wrap gap-2">
                {shown.computed && (
                  <a href={`/api/hr/payslips/${shown.computed.id}/pdf`} target="_blank" rel="noopener noreferrer" className={`${LOOK_BUTTON_MAIN} flex-1 basis-full sm:basis-auto`}>
                    <Download className="size-4" aria-hidden /> Download PDF
                  </a>
                )}
                {shown.uploaded && (
                  <>
                    <a href={`/api/hr/payslip-documents/${shown.uploaded.id}`} target="_blank" rel="noopener noreferrer" className={`${shown.computed ? LOOK_BUTTON : LOOK_BUTTON_MAIN} min-w-0 flex-1`}>
                      <Eye className="size-4" aria-hidden /> {shown.computed ? "View uploaded" : "View"}
                    </a>
                    <a href={`/api/hr/payslip-documents/${shown.uploaded.id}?download=1`} className={`${LOOK_BUTTON} min-w-0 flex-1`}>
                      <Download className="size-4 text-primary" aria-hidden /> Download
                    </a>
                  </>
                )}
              </div>
            </SectionCard>
          )}
        </div>
      )}
    </div>
  );
}
