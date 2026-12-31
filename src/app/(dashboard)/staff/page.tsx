import type { Metadata } from "next";
import Link from "next/link";
import { BanknoteIcon, UsersIcon } from "lucide-react";

import { getStaffProfiles, getStaffSchedule } from "@/actions/staff.actions";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { PageHelp } from "@/lib/page-help";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { StaffSchedule } from "./_components/staff-schedule";
import { StaffProfileCard } from "./_components/staff-profile-card";
import { ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";

export const metadata: Metadata = { title: "Staff Scheduling" };

// ============================================================
// Staff Scheduling Page
// ============================================================

export default async function StaffPage() {
  const [profilesResult, scheduleResult] = await Promise.all([
    getStaffProfiles(),
    getStaffSchedule(),
  ]);

  const profiles = profilesResult.success ? profilesResult.data : [];
  const shifts = scheduleResult.success ? scheduleResult.data : [];

  // Build a lightweight list for the schedule component dropdown
  const staffProfilesForSchedule = profiles.map((p) => ({
    id: p.id,
    user: p.user,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        aura
        title="Staff scheduling"
        help={<PageHelp id="staff" />}
        description="Manage staff profiles, shifts, and schedules."
      >
        <Link href="/staff/payroll" className={LOOK_BUTTON}>
          <BanknoteIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
          Payroll
        </Link>
      </PageHeader>

      <Tabs defaultValue="schedule" className="space-y-4">
        <ListTabsList className="md:px-0">
          <ListTabsTrigger value="schedule">Schedule</ListTabsTrigger>
          <ListTabsTrigger value="profiles">Staff profiles</ListTabsTrigger>
        </ListTabsList>

        <TabsContent value="schedule">
          <StaffSchedule
            shifts={shifts}
            staffProfiles={staffProfilesForSchedule}
          />
        </TabsContent>

        <TabsContent value="profiles">
          {profiles.length === 0 ? (
            <div className="rounded-[17px] border border-dashed border-border bg-card/40">
              <EmptyState
                icon={<UsersIcon className="size-5" />}
                title="No staff profiles yet"
                description="Staff profiles are created automatically when shifts are assigned to users."
              />
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 animate-stagger-1">
              {profiles.map((profile) => (
                <StaffProfileCard key={profile.id} profile={profile} />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
