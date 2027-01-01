import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { QuickActions } from "@/components/ui/quick-actions";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { formatINR } from "@/lib/utils";
import { hasPermission } from "@/lib/permissions";
import {
  getCurrentPeriod, getFinAccounts, getJournalEntries, getTrialBalance,
} from "@/actions/finance.actions";
import { FinanceWorkspace } from "./_components/finance-workspace";
import { NewJournalDialog } from "./_components/new-journal-dialog";

export const metadata = { title: "Finance · Veloria Grand" };

// The roles createManualJournal accepts (FINANCE_ROLES in
// src/actions/finance.actions.ts, a "use server" file that cannot export it).
// Read-only Finance roles such as AUDITOR reach this page with finance:read but
// would only get "Not authorized." on posting, so they are not offered it.
const JOURNAL_ROLES = ["SUPER_ADMIN", "ADMIN", "FINANCE"];

export default async function FinancePage() {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!role || !hasPermission(role, "finance:read")) redirect("/dashboard");

  const [period, accounts, entries, trialBalance] = await Promise.all([
    getCurrentPeriod(),
    getFinAccounts(),
    getJournalEntries(),
    getTrialBalance(),
  ]);

  const canAdmin = role === "SUPER_ADMIN" || role === "ADMIN";
  const seeded = !!period?.seeded;
  const ledgerDifference = Math.round(Math.abs(trialBalance.totalDebit - trialBalance.totalCredit) * 100) / 100;
  const accountOptions = accounts.map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type }));

  // The page's one action, its create: a journal entry. Only once the ledger
  // is seeded (before that the setup message below owns the page and there is
  // no chart of accounts to post to), and only for the roles that can post.
  // The command centre, cash flow and reports are reached from the sidebar.
  const actions =
    seeded && JOURNAL_ROLES.includes(role) ? (
      <QuickActions leading={<NewJournalDialog accounts={accountOptions} variant="header" />} />
    ) : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="General Ledger"
        title="Finance"
        description="Inspect the trial balance and post balanced journal entries."
        actions={actions}
      />

      {/* The ledger in one line (the owner's design). All four come from the
          trial balance and the journal this page already loads. */}
      {seeded && (
        <MetricStrip>
          {/* Every cell carries a quiet line, so the four stand level. */}
          <StatTile label="Debit total" value={<span className="numeric">{formatINR(trialBalance.totalDebit)}</span>} sub="From the trial balance" />
          <StatTile label="Credit total" value={<span className="numeric">{formatINR(trialBalance.totalCredit)}</span>} sub="From the trial balance" />
          <StatTile
            label="Difference"
            value={<span className="numeric">{formatINR(ledgerDifference)}</span>}
            trend={
              trialBalance.balanced
                ? { text: "Balanced", tone: "neutral", intent: "good" }
                : { text: "Out of balance", tone: "neutral", intent: "bad" }
            }
          />
          {/* The journal loads its latest 50 entries, so 50 means "50 or more". */}
          <StatTile label="Journal entries" value={entries.length >= 50 ? "50+" : entries.length} sub={period ? `FY ${period.fy} · Period ${period.period}` : undefined} />
        </MetricStrip>
      )}

      <FinanceWorkspace
        seeded={seeded}
        period={period ? { fy: period.fy, period: period.period, status: period.status } : null}
        accounts={accountOptions}
        entries={entries.map((e) => ({
          id: e.id, entryNo: e.entryNo,
          date: (e.date instanceof Date ? e.date.toISOString() : String(e.date)),
          narration: e.narration, status: e.status, sourceModule: e.sourceModule,
          total: e.total, lines: e.lines,
        }))}
        trialBalance={trialBalance}
        canAdmin={canAdmin}
      />
    </div>
  );
}
