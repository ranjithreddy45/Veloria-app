"use client";

import { LayoutList, KanbanIcon } from "lucide-react";

import { ListBody, ListCard, ListTab, ListTabs } from "@/components/ui/list-card";
import { ViewTabs } from "@/components/ui/view-tabs";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { TaskList } from "./task-list";
import { TasksBoardView } from "./tasks-board-view";
import type { TaskItem } from "./task-board";

// ============================================================
// TasksViews: the one list card of the Tasks page.
// Its tab row carries the task count and, at the right end, the List / Board
// switch (as on Leads). List is the table; Board is a read-only KanbanBoard
// over the SAME already-fetched tasks. View-layer only.
// ============================================================

type View = "list" | "board";

interface TasksViewsProps {
  tasks: TaskItem[];
}

export function TasksViews({ tasks }: TasksViewsProps) {
  const [view, setView] = useRememberedState<View>("tasks-views:view", "list", {
    accept: (v) => v === "list" || v === "board",
  });

  const tabs = (
    <ListTabs
      label="Tasks"
      end={
        <ViewTabs
          variant="segment"
          value={view}
          onValueChange={setView}
          options={[
            { value: "list", label: "List", icon: LayoutList },
            { value: "board", label: "Board", icon: KanbanIcon },
          ]}
        />
      }
    >
      <ListTab active count={tasks.length}>
        All tasks
      </ListTab>
    </ListTabs>
  );

  if (view === "list") return <TaskList tasks={tasks} tabs={tabs} />;

  return (
    <ListCard>
      {tabs}
      <ListBody className="py-4 md:border-t-0 md:p-[18px]">
        <TasksBoardView tasks={tasks} />
      </ListBody>
    </ListCard>
  );
}
