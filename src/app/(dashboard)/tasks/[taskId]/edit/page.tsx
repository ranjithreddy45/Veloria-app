import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRightIcon } from "lucide-react";
import {
  getTask,
  getTeamMembers,
  getBookingsForSelect,
} from "@/actions/task.actions";
import { PageHeader } from "@/components/layout/page-header";
import { TaskForm } from "../../_components/task-form";

export const metadata: Metadata = { title: "Edit task" };

// ============================================================
// Edit Task Page
// ============================================================

interface EditTaskPageProps {
  params: Promise<{ taskId: string }>;
}

export default async function EditTaskPage({ params }: EditTaskPageProps) {
  const { taskId } = await params;

  const [taskResult, membersResult, bookingsResult] = await Promise.all([
    getTask(taskId),
    getTeamMembers(),
    getBookingsForSelect(),
  ]);

  if (!taskResult.success || !taskResult.data) {
    notFound();
  }

  const task = taskResult.data;
  const teamMembers = membersResult.success ? membersResult.data : [];
  const bookings = bookingsResult.success ? bookingsResult.data : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Edit task"
        eyebrow={
          <span className="flex min-w-0 items-center gap-1.5">
            <Link href="/tasks" className="transition-colors hover:text-primary">
              Tasks
            </Link>
            <ChevronRightIcon className="size-3 opacity-50" aria-hidden />
            <Link href={`/tasks/${task.id}`} className="truncate transition-colors hover:text-primary">
              {task.title}
            </Link>
          </span>
        }
      />
      <div className="max-w-3xl">
        <TaskForm
          task={{
            id: task.id,
            title: task.title,
            description: task.description,
            priority: task.priority as "LOW" | "MEDIUM" | "HIGH" | "URGENT",
            dueDate: task.dueDate,
            assigneeId: task.assigneeId,
            bookingId: task.bookingId,
          }}
          teamMembers={teamMembers}
          bookings={bookings}
        />
      </div>
    </div>
  );
}
