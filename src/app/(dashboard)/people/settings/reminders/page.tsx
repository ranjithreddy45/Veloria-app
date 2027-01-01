import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { listReminderRules } from "@/actions/hr-reminder.actions";
import { AddReminderButton, RemindersAdmin, type ReminderRule } from "./_components/reminders-admin";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { LookBanner } from "../../_components/look-banner";

export const metadata: Metadata = { title: "HR Reminders" };

export default async function HrRemindersPage() {
  if (!FEATURES.hr) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:admin")) redirect("/people");

  const rules = (await listReminderRules()) as unknown as ReminderRule[];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reminders"
        description="Set the lead time and recipient for each automated HR reminder."
      >
        <Link href="/people/settings" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> People settings
        </Link>
        <AddReminderButton />
      </PageHeader>
      {rules.length > 0 && (
        <LookBanner
          title={`${rules.filter((r) => r.active).length} active`}
        >
          Reminders go out by themselves each day, ahead of birthdays, work anniversaries, document expiries and more.
        </LookBanner>
      )}
      <RemindersAdmin rules={rules} />
    </div>
  );
}
