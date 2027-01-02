"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { type ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import { istWallClock } from "@/lib/india-time";
import {
  MoreHorizontalIcon,
  PencilIcon,
  TrashIcon,
  ExternalLinkIcon,
  ListChecksIcon,
} from "lucide-react";
import { toast } from "sonner";

import { DataTable, DataTableColumnHeader } from "@/components/shared/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Face, initialsOf } from "@/components/ui/list-card";
import { RowTitle } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { deleteTask } from "@/actions/task.actions";
import type { TaskItem } from "./task-board";

// ============================================================
// Status Colors
// ============================================================

const TASK_STATUS_TONES: Record<string, "gold" | "purple" | "blue" | "teal"> = {
  TODO: "gold",
  IN_PROGRESS: "purple",
  IN_REVIEW: "blue",
  DONE: "teal",
};

// Priority is the same pastel badge as the status, without the dot, so the
// row reads as one badge system.
const TASK_PRIORITY_TONES: Record<string, "grey" | "blue" | "gold" | "red"> = {
  LOW: "grey",
  MEDIUM: "blue",
  HIGH: "gold",
  URGENT: "red",
};

const STATUS_LABELS: Record<string, string> = {
  TODO: "To do",
  IN_PROGRESS: "In progress",
  IN_REVIEW: "In review",
  DONE: "Done",
};

// ============================================================
// Columns
// ============================================================

function getColumns(
  onDelete: (id: string) => void,
  onNavigate: (id: string) => void,
  onEdit: (id: string) => void
): ColumnDef<TaskItem>[] {
  return [
    {
      accessorKey: "title",
      meta: { label: "Task" },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Task" />
      ),
      cell: ({ row }) => (
        <RowTitle
          href={`/tasks/${row.original.id}`}
          sub={row.original.booking ? row.original.booking.eventName : "No booking"}
        >
          {row.getValue("title")}
        </RowTitle>
      ),
    },
    {
      accessorKey: "status",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Status" />
      ),
      cell: ({ row }) => {
        const status = row.getValue("status") as string;
        return (
          <Badge variant={TASK_STATUS_TONES[status] ?? "grey"} dot>
            {STATUS_LABELS[status] ?? status}
          </Badge>
        );
      },
    },
    {
      accessorKey: "priority",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Priority" />
      ),
      cell: ({ row }) => {
        const priority = row.getValue("priority") as string;
        return (
          <Badge variant={TASK_PRIORITY_TONES[priority] ?? "grey"}>
            {priority.charAt(0) + priority.slice(1).toLowerCase()}
          </Badge>
        );
      },
    },
    {
      accessorKey: "dueDate",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Due date" />
      ),
      cell: ({ row }) => {
        const date = row.getValue("dueDate") as Date | null;
        if (!date) return <span className="text-muted-foreground">--</span>;

        const isOverdue =
          new Date(date) < new Date() &&
          row.original.status !== "DONE";

        return (
          <span className={cn("numeric", isOverdue && "font-medium text-destructive")}>
            {format(istWallClock(date), "dd MMM yyyy")}
          </span>
        );
      },
    },
    {
      accessorKey: "assignee",
      header: "Assignee",
      cell: ({ row }) => {
        const assignee = row.original.assignee;
        if (!assignee) return <span className="text-muted-foreground">--</span>;

        return (
          <div className="flex items-center gap-2">
            {/* The person's own photo when they have added one, their initials otherwise. */}
            {assignee.image ? (
              <Avatar className="size-[26px]">
                <AvatarImage src={assignee.image} alt="" />
                <AvatarFallback className="text-[10.5px] font-semibold">
                  {initialsOf(assignee.name ?? assignee.email)}
                </AvatarFallback>
              </Avatar>
            ) : (
              <Face name={assignee.name ?? assignee.email} seed={assignee.email ?? undefined} className="size-[26px] text-[10.5px]" />
            )}
            <span className="max-w-[140px] truncate">{assignee.name ?? assignee.email}</span>
          </div>
        );
      },
    },
    {
      id: "checklist",
      header: "Checklist",
      cell: ({ row }) => {
        const items = row.original.checklistItems;
        if (!items || items.length === 0) {
          return <span className="text-muted-foreground">--</span>;
        }
        const completed = items.filter((i) => i.isCompleted).length;
        const total = items.length;
        const pct = Math.round((completed / total) * 100);

        return (
          <div className="flex items-center gap-2">
            <div className="h-1.5 w-12 rounded-full bg-muted">
              <div
                className={cn(
                  "h-1.5 rounded-full",
                  completed === total ? "bg-success" : "bg-primary"
                )}
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="text-xs text-muted-foreground">
              {completed}/{total}
            </span>
          </div>
        );
      },
    },
    {
      id: "actions",
      cell: ({ row }) => {
        const task = row.original;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${task.title}`}>
                <MoreHorizontalIcon className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem onClick={() => onNavigate(task.id)}>
                <ExternalLinkIcon className="mr-2 size-4" />
                View
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onEdit(task.id)}>
                <PencilIcon className="mr-2 size-4" />
                Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive"
                onClick={() => onDelete(task.id)}
              >
                <TrashIcon className="mr-2 size-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];
}

// ============================================================
// Props
// ============================================================

interface TaskListProps {
  tasks: TaskItem[];
  /** The list card's tab row (count and the List / Board switch). */
  tabs?: React.ReactNode;
}

// ============================================================
// Component
// ============================================================

export function TaskList({ tasks, tabs }: TaskListProps) {
  const router = useRouter();

  const handleDelete = async (id: string) => {
    const result = await deleteTask(id);
    if (result.success) {
      toast.success("Task deleted");
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  const handleNavigate = (id: string) => {
    router.push(`/tasks/${id}`);
  };

  const handleEdit = (id: string) => {
    router.push(`/tasks/${id}/edit`);
  };

  const columns = getColumns(handleDelete, handleNavigate, handleEdit);

  return (
    <DataTable
      columns={columns}
      data={tasks}
      tabs={tabs}
      searchKey="title"
      searchPlaceholder="Find task"
      searchFields={(t) => [t.title, t.assignee?.name, t.assignee?.email, t.booking?.eventName]}
      empty={
        <EmptyState
          icon={<ListChecksIcon className="size-6" />}
          title="No tasks here"
          description="Nothing matches this tab or search. Choose All tasks, or add a task with New task."
          className="py-8"
        />
      }
    />
  );
}
