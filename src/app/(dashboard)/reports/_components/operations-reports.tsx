"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import {
  CalendarCheck,
  IndianRupee,
  CheckCircle,
  Clock,
  Users,
  Loader2,
} from "lucide-react";
import { chartFill, ReportFigure, REPORT_TONE_TEXT, statusWords } from "./report-figure";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  getDailyOperationsSummary,
  getTaskCompletionReport,
  type DateRange,
  type DailyOperationsSummaryData,
  type TaskCompletionReportData,
} from "@/actions/report.actions";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import {
  ChartContainer,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { ReportExportButton } from "./report-export-button";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { istWallClock } from "@/lib/india-time";

// ============================================================
// Helpers
// ============================================================

function formatINR(value: number): string {
  if (value >= 10000000) return `\u20B9${(value / 10000000).toFixed(1)}Cr`;
  if (value >= 100000) return `\u20B9${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `\u20B9${(value / 1000).toFixed(0)}K`;
  return `\u20B9${value.toLocaleString("en-IN")}`;
}

function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// ============================================================
// Component
// ============================================================

interface OperationsReportsProps {
  range: DateRange;
}

export function OperationsReports({ range }: OperationsReportsProps) {
  // A day, so it is kept for the day only. It starts on India's today, on the server pass too.
  const [selectedDate, setSelectedDate] = useRememberedState<string>("operations-reports:date", formatDate(istWallClock(new Date())), {
    keep: "today",
    accept: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(v).getTime()),
  });
  const [dailyData, setDailyData] = React.useState<DailyOperationsSummaryData | null>(null);
  const [dailyLoading, setDailyLoading] = React.useState(true);
  const [taskData, setTaskData] = React.useState<TaskCompletionReportData | null>(null);
  const [taskLoading, setTaskLoading] = React.useState(true);

  // Fetch daily ops on date change
  React.useEffect(() => {
    setDailyLoading(true);
    getDailyOperationsSummary(new Date(selectedDate)).then((res) => {
      if (res.success) setDailyData(res.data);
      setDailyLoading(false);
    });
  }, [selectedDate]);

  // Fetch task completion on range change
  React.useEffect(() => {
    setTaskLoading(true);
    getTaskCompletionReport(range).then((res) => {
      if (res.success) setTaskData(res.data);
      setTaskLoading(false);
    });
  }, [range]);

  const taskChartConfig: ChartConfig = {
    completionRate: { label: "Completion Rate", color: "#4e9083" },
  };

  return (
    <div className="space-y-6">
      {/* Card 1: Daily Operations Summary */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardTitle>Daily operations summary</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">Overview for a selected day</p>
            </div>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              aria-label="Day"
              className="h-10 rounded-[9px] border border-input bg-card px-3 text-[13px] text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </div>
        </CardHeader>
        <CardContent className="pb-4">
          {dailyLoading ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground">
              <Loader2 className="mr-2 size-5 animate-spin" /> Loading daily summary...
            </div>
          ) : dailyData ? (
            <div className="space-y-4">
              {/* KPI Grid 2x3 */}
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                <ReportFigure label="Bookings today" value={dailyData.bookingsToday} icon={<CalendarCheck />} />
                <ReportFigure label="Payments collected" value={formatINR(dailyData.paymentsCollected)} icon={<IndianRupee />} />
                <ReportFigure label="Tasks completed" value={dailyData.tasksCompleted} icon={<CheckCircle />} />
                <ReportFigure
                  label="Tasks pending"
                  value={dailyData.tasksPending}
                  tone={dailyData.tasksPending > 0 ? "wait" : undefined}
                  icon={<Clock />}
                />
                <ReportFigure label="Staff on duty" value={dailyData.staffOnDuty} icon={<Users />} />
              </div>

              {/* Upcoming Events */}
              {dailyData.upcomingEvents.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold text-muted-foreground">
                    Events for this day
                  </h4>
                  <div className="space-y-2">
                    {dailyData.upcomingEvents.map((event, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between gap-3 rounded-[10px] border border-[color:var(--look-rule,var(--border))] px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[13.5px] font-[650] text-foreground">{event.name}</p>
                          <p className="truncate text-[12px] text-muted-foreground">{event.venue}</p>
                        </div>
                        <Badge variant="pink">{statusWords(event.time)}</Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {dailyData.upcomingEvents.length === 0 && (
                <p className="py-4 text-center text-sm text-muted-foreground">No events scheduled for this day</p>
              )}
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">No data available</p>
          )}
        </CardContent>
      </Card>

      {/* Card 2: Task Completion by Assignee */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardTitle>Task completion by assignee</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">Performance metrics per team member</p>
            </div>
            {taskData && (
              <ReportExportButton
                data={taskData.assignees as unknown as Record<string, unknown>[]}
                columns={[
                  { key: "name", label: "Assignee Name" },
                  { key: "total", label: "Total Tasks" },
                  { key: "completed", label: "Completed" },
                  { key: "pending", label: "Pending" },
                  { key: "overdue", label: "Overdue" },
                  { key: "completionRate", label: "Completion Rate %" },
                ]}
                filename="task-completion"
              />
            )}
          </div>
        </CardHeader>
        <CardContent className="pb-4">
          {taskLoading ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground">
              <Loader2 className="mr-2 size-5 animate-spin" /> Loading task data...
            </div>
          ) : taskData ? (
            <div className="space-y-4">
              {/* KPI: Overall Completion Rate */}
              <ReportFigure
                label="Overall completion rate"
                value={`${taskData.overall.completionRate}%`}
                sub={`${taskData.overall.completed} of ${taskData.overall.total} tasks completed`}
                icon={<CheckCircle />}
              />

              {/* Charts Row: Task Status Pie + Stacked Assignee Bar */}
              {taskData.assignees.length > 0 && (() => {
                const totalCompleted = taskData.assignees.reduce((s, a) => s + a.completed, 0);
                const totalPending = taskData.assignees.reduce((s, a) => s + a.pending, 0);
                const totalOverdue = taskData.assignees.reduce((s, a) => s + a.overdue, 0);
                const taskStatusData = [
                  { name: "Completed", value: totalCompleted, fill: "#4e9083" },
                  { name: "Pending", value: totalPending, fill: "#d99225" },
                  { name: "Overdue", value: totalOverdue, fill: "#df596e" },
                ].filter((d) => d.value > 0);

                return (
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    {/* Task Status Overview Pie */}
                    <div className="lg:col-span-4">
                      <p className="mb-2 text-xs font-medium text-muted-foreground text-center">Task Status Overview</p>
                      <ChartContainer
                        config={taskStatusData.reduce((acc, s) => {
                          acc[s.name] = { label: s.name, color: chartFill(s.fill) };
                          return acc;
                        }, {} as Record<string, { label: string; color: string }>)}
                        className="mx-auto h-[200px] w-full"
                      >
                        <PieChart>
                          <Tooltip content={<ChartTooltipContent hideLabel />} />
                          <Pie data={taskStatusData} cx="50%" cy="50%" innerRadius={40} outerRadius={70} paddingAngle={3} dataKey="value" nameKey="name" stroke="white" strokeWidth={2}>
                            {taskStatusData.map((entry, i) => (
                              <Cell key={i} fill={chartFill(entry.fill)} />
                            ))}
                          </Pie>
                        </PieChart>
                      </ChartContainer>
                      <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
                        {taskStatusData.map((s) => (
                          <div key={s.name} className="flex items-center gap-1.5">
                            <div className="size-2 shrink-0 rounded-full" style={{ backgroundColor: chartFill(s.fill) }} />
                            <span className="text-meta text-muted-foreground">{s.name}: {s.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Stacked Bar: Completed / Pending / Overdue per Assignee */}
                    <div className="lg:col-span-8">
                      <p className="mb-2 text-xs font-medium text-muted-foreground text-center">Tasks by Assignee (Completed / Pending / Overdue)</p>
                      <ChartContainer
                        config={{
                          completed: { label: "Completed", color: "#4e9083" },
                          pending: { label: "Pending", color: "#d99225" },
                          overdue: { label: "Overdue", color: "#df596e" },
                        }}
                        className="h-[250px] w-full"
                      >
                        <BarChart
                          data={taskData.assignees}
                          layout="vertical"
                          margin={{ top: 0, right: 10, left: 0, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--look-rule, #ece8e6)" />
                          <XAxis type="number" allowDecimals={false} fontSize={12} />
                          <YAxis type="category" dataKey="name" width={120} fontSize={11} />
                          <Tooltip content={<ChartTooltipContent />} />
                          <Legend wrapperStyle={{ fontSize: 12 }} />
                          <Bar dataKey="completed" stackId="tasks" fill="#4e9083" />
                          <Bar dataKey="pending" stackId="tasks" fill="#d99225" />
                          <Bar dataKey="overdue" stackId="tasks" fill="#df596e" radius={[0, 4, 4, 0]} />
                        </BarChart>
                      </ChartContainer>
                    </div>
                  </div>
                );
              })()}

              {/* Table */}
              {taskData.assignees.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left">
                        <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Assignee name</th>
                        <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Total</th>
                        <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Completed</th>
                        <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Pending</th>
                        <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Overdue</th>
                        <th className="pb-2 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {taskData.assignees.map((assignee) => (
                        <tr key={assignee.name} className="border-b border-border">
                          <td className="py-2.5 pr-4 font-medium">{assignee.name}</td>
                          <td className="py-2.5 pr-4 text-right">{assignee.total}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{assignee.completed}</td>
                          <td className={cn("py-2.5 pr-4 text-right tabular-nums", assignee.pending > 0 && REPORT_TONE_TEXT.wait)}>{assignee.pending}</td>
                          <td className={cn("py-2.5 pr-4 text-right tabular-nums", assignee.overdue > 0 && REPORT_TONE_TEXT.owed)}>{assignee.overdue}</td>
                          <td className="py-2.5 text-right font-medium">{assignee.completionRate}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="py-8 text-center text-sm text-muted-foreground">No task data</p>
              )}
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">No data available</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
