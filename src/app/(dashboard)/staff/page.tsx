import type { Metadata } from "next";
import Link from "next/link";
import { BanknoteIcon, UsersIcon } from "lucide-react";

import { getStaffProfiles, getStaffSchedule } from "@/actions/staff.actions";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON, LOOK_CARD } from "@/lib/ui/workspace-look";
import { PageHelp } from "@/lib/page-help";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StaffSchedule } from "./_components/staff-schedule";
import { StaffProfileCard } from "./_components/staff-profile-card";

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
        title="Staff"
        help={<PageHelp id="staff" />}
        description="Assign staff to shifts and check coverage for the day."
      >
        <Link href="/staff/payroll" className={LOOK_BUTTON}>
          <BanknoteIcon className="size-4" />
          Payroll
        </Link>
      </PageHeader>

      <Tabs defaultValue="schedule" className="space-y-4">
        {/* The design's two-way switch: the shift schedule or the people. */}
        <TabsList>
          <TabsTrigger value="schedule">Schedule</TabsTrigger>
          <TabsTrigger value="profiles">Staff profiles</TabsTrigger>
        </TabsList>

        <TabsContent value="schedule">
          <StaffSchedule
            shifts={shifts}
            staffProfiles={staffProfilesForSchedule}
          />
        </TabsContent>

        <TabsContent value="profiles">
          {profiles.length === 0 ? (
            <div className={LOOK_CARD}>
              <EmptyState
                icon={<UsersIcon className="size-5" />}
                title="No staff profiles yet"
                description="A staff profile is made by itself the first time a person is given a shift. Add a shift on the Schedule tab to start."
              />
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
