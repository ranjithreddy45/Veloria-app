import type { Metadata } from "next";
import Link from "next/link";
import { getTeamMembers, getBookingsForSelect } from "@/actions/task.actions";
import { PageHeader } from "@/components/layout/page-header";
import { TaskForm } from "../_components/task-form";

export const metadata: Metadata = { title: "New task" };

// ============================================================
// New Task Page
// ============================================================

export default async function NewTaskPage() {
  const [membersResult, bookingsResult] = await Promise.all([
    getTeamMembers(),
    getBookingsForSelect(),
  ]);

  const teamMembers = membersResult.success ? membersResult.data : [];
  const bookings = bookingsResult.success ? bookingsResult.data : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="New task"
        eyebrow={
          <Link href="/tasks" className="transition-colors hover:text-primary">
            Tasks
          </Link>
        }
        description="Say what needs doing, who does it and by when."
      />
      <div className="max-w-3xl">
        <TaskForm teamMembers={teamMembers} bookings={bookings} />
      </div>
    </div>
  );
}
