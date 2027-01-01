import type { Metadata } from "next";
import Link from "next/link";
import { SettingsIcon } from "lucide-react";

import {
  getCommissionEntries,
  getCommissionRules,
} from "@/actions/commission.actions";
import { getUsers } from "@/actions/user.actions";
import { getBookings } from "@/actions/booking.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { ListCard, ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { CommissionTable } from "./_components/commission-table";
import { CommissionRuleForm } from "./_components/commission-rule-form";
import { CommissionCalcDialog } from "./_components/commission-calc-dialog";
import { CommissionStatStrip } from "./_components/commission-stats";
import { HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata: Metadata = { title: "Commissions" };

// ============================================================
// Commissions Page
// ============================================================

export default async function CommissionsPage() {
  const [entriesResult, rulesResult, usersResult, bookingsResult] =
    await Promise.all([
      getCommissionEntries(),
      getCommissionRules(),
      getUsers({ limit: 200, staffOnly: true }),
      getBookings({ limit: 200 }),
    ]);

  const entries = entriesResult.success ? entriesResult.data : [];
  const rules = rulesResult.success ? rulesResult.data : [];

  // Picker options for the Calculate Commission dialog. These reads are gated
  // by their own permissions (users:read / bookings:read); if the current user
  // lacks them the lists fall back to empty and the dialog simply shows nothing
  // to pick — the action re-validates everything server-side regardless.
  const users = usersResult.success ? usersResult.data.users : [];
  const bookings = bookingsResult.success ? bookingsResult.data.data : [];

  // Totals are computed server-side over the full filtered set (aggregation),
  // so they remain accurate even though the entries list above is capped.
  const totals =
    entriesResult.success && entriesResult.totals
      ? entriesResult.totals
      : { count: 0, total: 0, pending: 0, paid: 0 };

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        title="Commissions"
        help={<PageHelp id="commissions" />}
        description="Apply commission rules and review pending earnings against wins."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/settings/commissions">
                <SettingsIcon className="size-4" />
                Manage rules
              </Link>
            </Button>
            {/* The page's main action. */}
            <CommissionCalcDialog
              rules={rules.map((r) => ({
                id: r.id,
                name: r.name,
                percentage: Number(r.percentage),
                isActive: r.isActive,
              }))}
              users={users.map((u) => ({
                id: u.id,
                name: u.name,
                email: u.email,
              }))}
              bookings={bookings.map((b) => ({
                id: b.id,
                bookingNumber: b.bookingNumber,
                eventName: b.eventName,
                totalAmount: Number(b.totalAmount),
              }))}
            />
          </>
        }
      />

      {/* The totals first, in one line (the owner's design); then the tabs. */}
      <CommissionStatStrip totals={totals} />

      {/* One list card: the two tabs, then the entries table or the rules. */}
      <Tabs defaultValue="entries">
        <ListCard>
          <ListTabsList aria-label="Commissions">
            <ListTabsTrigger value="entries" count={totals.count}>Entries</ListTabsTrigger>
            <ListTabsTrigger value="rules" count={rules.length}>Rules</ListTabsTrigger>
          </ListTabsList>

          <TabsContent value="entries">
            <CommissionTable data={entries} />
          </TabsContent>

          <TabsContent value="rules">
            <CommissionRuleForm initialRules={rules} />
          </TabsContent>
        </ListCard>
      </Tabs>
    </div>
  );
}
