import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { listPrivacyRequests, getConsentSummary } from "@/actions/privacy.actions";
import { PageHeader } from "@/components/layout/page-header";
import { ShieldCheck } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PRIVACY_REQUEST_STATUS_LABEL, type PrivacyRequestStatus } from "@/lib/privacy/policy";
import { PrivacyQueue } from "./_components/privacy-queue";

// ============================================================
// /settings/privacy — DPDP request queue + consent ledger.
// Gated on users:manage-roles (ADMIN / SUPER_ADMIN hold it); the actions
// re-check the same gate, and ROUTE_PERMISSIONS covers the route in
// middleware.
// ============================================================

export const metadata: Metadata = { title: "Privacy & Consent" };

const STATUS_ORDER: PrivacyRequestStatus[] = ["OPEN", "IN_PROGRESS", "DONE", "REJECTED"];

export default async function PrivacySettingsPage() {
  const session = await auth();
  const role = String(session?.user?.role ?? "");
  const allowed =
    role === "SUPER_ADMIN" || role === "ADMIN" || hasPermission(role, "users:manage-roles");
  if (!session?.user || !allowed) redirect("/not-authorized");

  const [queue, consent] = await Promise.all([listPrivacyRequests(), getConsentSummary()]);
  if (!queue.success) redirect("/not-authorized");

  const { requests, counts } = queue.data;
  const openCount = counts.OPEN + counts.IN_PROGRESS;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Privacy & Consent"
        description={
          <>
            Review privacy requests and consent records by purpose. Requests come from the public{" "}
            <Link href="/privacy" target="_blank" className="font-medium text-primary hover:underline">
              Privacy policy
            </Link>{" "}
            page. Verify the requester first, act, then close with a note: the DPDP Act expects a response within 30 days.
          </>
        }
      />

      {/* Counts: one joined strip */}
      <MetricStrip>
        {STATUS_ORDER.map((s) => (
          <StatTile key={s} label={PRIVACY_REQUEST_STATUS_LABEL[s]} value={counts[s]} />
        ))}
      </MetricStrip>

      {/* Queue */}
      <SectionCard
        title="Requests"
        description={`${openCount} awaiting action`}
        flush
      >
        <PrivacyQueue requests={requests} />
      </SectionCard>

      {/* Consent ledger */}
      <SectionCard
        title="Consent ledger"
        description="Every tick on a public form is recorded with the exact sentence shown, the form it came from and a hashed IP: the evidence behind “did they agree?”."
        flush={consent.success && consent.data.bySource.length > 0}
      >
        {!consent.success ? (
          <p className="text-[13px] text-muted-foreground">{consent.error}</p>
        ) : (
          <>
            <div
              className={
                consent.data.bySource.length > 0
                  ? "flex flex-wrap gap-x-8 gap-y-2 border-b border-[color:var(--look-rule,var(--border))] px-[15px] pb-4 text-[13px] sm:px-[22px]"
                  : "flex flex-wrap gap-x-8 gap-y-2 text-[13px]"
              }
            >
              <span>
                <span className="numeric font-semibold text-foreground">{consent.data.total}</span>{" "}
                <span className="text-muted-foreground">recorded in total</span>
              </span>
              <span>
                <span className="numeric font-semibold text-foreground">{consent.data.last30Days}</span>{" "}
                <span className="text-muted-foreground">in the last 30 days</span>
              </span>
            </div>
            {consent.data.bySource.length === 0 ? (
              <EmptyState
                icon={<ShieldCheck />}
                title="No consent recorded yet"
                description="Records start the moment a public form is submitted with the checkbox ticked."
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Form</TableHead>
                    <TableHead>Purpose</TableHead>
                    <TableHead className="text-right">Records</TableHead>
                    <TableHead>Latest</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {consent.data.bySource.map((row) => (
                    <TableRow key={`${row.source}-${row.purpose}`}>
                      <TableCell>
                        <b>{row.source}</b>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{row.purpose}</TableCell>
                      <TableCell className="numeric text-right">{row.count}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {row.latest
                          ? new Date(row.latest).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                              timeZone: "Asia/Kolkata",
                            })
                          : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </>
        )}
      </SectionCard>
    </div>
  );
}
