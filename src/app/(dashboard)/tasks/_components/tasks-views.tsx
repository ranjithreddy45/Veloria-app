"use client";

import * as React from "react";
import { LayoutList, KanbanIcon } from "lucide-react";

import { ListBody, ListCard, ListTab, ListTabs } from "@/components/ui/list-card";
import { ViewTabs } from "@/components/ui/view-tabs";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { istDateKey } from "@/lib/home/ist";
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

type Tab = "all" | "open" | "today" | "overdue" | "done";

// The India day a date falls on. The server runs on UTC and the browser on India time: a day read from the
// machine's own clock gave the server and the browser different "Due today" counts between midnight and 5:30 am.
const dayKey = istDateKey;

export function TasksViews({ tasks }: TasksViewsProps) {
  const [view, setView] = useRememberedState<View>("tasks-views:view", "list", {
    accept: (v) => v === "list" || v === "board",
  });

  // The design's pill tabs. They only narrow the tasks already on the page.
  const [tab, setTab] = React.useState<Tab>("all");
  const groups = React.useMemo(() => {
    const now = new Date();
    const today = dayKey(now);
    const open = tasks.filter((t) => t.status !== "DONE");
    return {
      all: tasks,
      open,
      today: open.filter((t) => t.dueDate != null && dayKey(new Date(t.dueDate)) === today),
      overdue: open.filter((t) => t.dueDate != null && new Date(t.dueDate).getTime() < now.getTime()),
      done: tasks.filter((t) => t.status === "DONE"),
    } satisfies Record<Tab, TaskItem[]>;
  }, [tasks]);
  const shown = groups[tab];

  const TABS: { value: Tab; label: string }[] = [
    { value: "all", label: "All tasks" },
    { value: "open", label: "Open" },
    { value: "today", label: "Due today" },
    { value: "overdue", label: "Overdue" },
    { value: "done", label: "Done" },
  ];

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
      {TABS.map((t) => (
        <ListTab key={t.value} active={tab === t.value} count={groups[t.value].length} onClick={() => setTab(t.value)}>
          {t.label}
        </ListTab>
      ))}
    </ListTabs>
  );

  if (view === "list") return <TaskList tasks={shown} tabs={tabs} />;

  return (
    <ListCard>
      {tabs}
      <ListBody className="py-4 md:border-t-0 md:p-[18px]">
        <TasksBoardView tasks={shown} />
      </ListBody>
    </ListCard>
  );
}
