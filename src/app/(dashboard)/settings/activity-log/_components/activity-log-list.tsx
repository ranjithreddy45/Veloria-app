"use client";

import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import {
  Plus,
  Pencil,
  Trash2,
  ArrowRightLeft,
  History,
} from "lucide-react";
import { getActivityLogs } from "@/actions/activity.actions";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListBody, ListCard, ListPager, ListToolbar } from "@/components/ui/list-card";
import {
  RowOpen,
  RowTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowChevron,
} from "@/components/ui/table";
import { LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRememberedState } from "@/hooks/use-remembered-state";

// ============================================================
// Types
// ============================================================

interface ActivityLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  changes: unknown;
  createdAt: Date | string;
  user: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  };
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface ActivityLogListProps {
  initialLogs: ActivityLog[];
  initialPagination: Pagination | null;
  users: { id: string; name: string | null; email: string }[];
}

// ============================================================
// Helpers
// ============================================================

const ENTITY_ROUTES: Record<string, string> = {
  Contact: "/contacts",
  Lead: "/leads",
  Booking: "/bookings",
  Invoice: "/invoices",
  Payment: "/payments",
  Task: "/tasks",
};

const ENTITY_TONES: Record<string, "blue" | "purple" | "teal" | "gold" | "pink" | "grey"> = {
  Contact: "blue",
  Lead: "purple",
  Booking: "teal",
  Invoice: "gold",
  Payment: "teal",
  Task: "pink",
};

const ACTION_ICONS: Record<string, React.ElementType> = {
  created: Plus,
  updated: Pencil,
  deleted: Trash2,
  status_changed: ArrowRightLeft,
};

function getActionLabel(action: string, entityType: string): string {
  switch (action) {
    case "created":
      return `created a ${entityType.toLowerCase()}`;
    case "updated":
      return `updated a ${entityType.toLowerCase()}`;
    case "deleted":
      return `deleted a ${entityType.toLowerCase()}`;
    case "status_changed":
      return `changed status of a ${entityType.toLowerCase()}`;
    default:
      return `${action} a ${entityType.toLowerCase()}`;
  }
}

/** "created a lead" → "Created a lead", for the table's first column. */
function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ENTITY_TYPES = ["Contact", "Lead", "Booking", "Invoice", "Payment", "Task"];

// ============================================================
// Component
// ============================================================

export function ActivityLogList({
  initialLogs,
  initialPagination,
  users,
}: ActivityLogListProps) {
  const [logs, setLogs] = React.useState<ActivityLog[]>(initialLogs);
  const [pagination, setPagination] = React.useState<Pagination | null>(initialPagination);
  const [entityFilter, setEntityFilter] = useRememberedState<string>("activity-log-list:entity", "all", {
    accept: (v) => v === "all" || ENTITY_TYPES.includes(v),
  });
  const [userFilter, setUserFilter] = useRememberedState<string>("activity-log-list:user", "all", {
    accept: (v) => v === "all" || users.some((u) => u.id === v),
  });
  const [isLoading, setIsLoading] = React.useState(false);

  // Only the newest request may paint, so the rows always match the dropdowns
  // (remembered filters are put back just after the first, unfiltered request).
  const latestFetch = React.useRef(0);
  async function fetchLogs(page: number = 1) {
    const request = ++latestFetch.current;
    setIsLoading(true);
    try {
      const result = await getActivityLogs({
        page,
        limit: 30,
        entityType: entityFilter !== "all" ? entityFilter : undefined,
        userId: userFilter !== "all" ? userFilter : undefined,
      });
      if (request !== latestFetch.current) return;
      if (result.success) {
        setLogs(result.data.logs);
        setPagination(result.data.pagination);
      }
    } finally {
      if (request === latestFetch.current) setIsLoading(false);
    }
  }

  // Re-fetch when filters change
  React.useEffect(() => {
    fetchLogs(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityFilter, userFilter]);

  return (
    <ListCard>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-[15px] pt-[15px] sm:px-[22px] sm:pt-[20px]">
        <h2 className={LOOK_CARD_TITLE}>Activity history</h2>
        {pagination && (
          <p className="text-[13px] tabular-nums text-muted-foreground">
            {pagination.total} {pagination.total === 1 ? "entry" : "entries"}
          </p>
        )}
      </div>

      {/* Filters */}
      <ListToolbar>
        <Select value={entityFilter} onValueChange={setEntityFilter}>
          <SelectTrigger className="w-full sm:w-[170px]" aria-label="Record type">
            <SelectValue placeholder="Record type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {ENTITY_TYPES.map((type) => (
              <SelectItem key={type} value={type}>
                {type}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={userFilter} onValueChange={setUserFilter}>
          <SelectTrigger className="w-full sm:w-[210px]" aria-label="User">
            <SelectValue placeholder="User" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All users</SelectItem>
            {users.map((user) => (
              <SelectItem key={user.id} value={user.id}>
                {user.name ?? user.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ListToolbar>

      {/* Activity list */}
      <ListBody>
        {isLoading ? (
          <div className="flex items-center justify-center py-12 text-[13px] text-muted-foreground" role="status">
            Loading...
          </div>
        ) : logs.length === 0 ? (
          <EmptyState
            icon={<History />}
            title={entityFilter !== "all" || userFilter !== "all" ? "No activity matches these filters" : "No activity yet"}
            description={
              entityFilter !== "all" || userFilter !== "all"
                ? "Choose All types and All users to see every action."
                : "Actions appear here as people create, change and delete records."
            }
          />
        ) : (
          <>
          {/* Laptop: the table of the design. Phone: the same entries as rows. */}
          <div className="max-md:hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Activity</TableHead>
                  <TableHead>Module</TableHead>
                  <TableHead>When</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead className="w-[34px]">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => {
                  const ActionIcon = ACTION_ICONS[log.action] ?? History;
                  const entityRoute = ENTITY_ROUTES[log.entityType];
                  const who = log.user.name ?? log.user.email;
                  const opens = entityRoute && log.action !== "deleted";

                  return (
                    <TableRow key={log.id}>
                      <TableCell>
                        <RowTitle lead={<Face name={who} seed={log.user.id} />} className="[&>span]:max-w-[460px]">
                          {sentenceCase(getActionLabel(log.action, log.entityType))}
                        </RowTitle>
                      </TableCell>
                      <TableCell>
                        <Badge variant={ENTITY_TONES[log.entityType] ?? "grey"}>{log.entityType}</Badge>
                      </TableCell>
                      <TableCell>
                        <span className="flex items-center gap-1.5 whitespace-nowrap">
                          <ActionIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                          {formatDistanceToNow(new Date(log.createdAt), { addSuffix: true })}
                        </span>
                      </TableCell>
                      <TableCell>{who}</TableCell>
                      {opens ? (
                        <TableRowChevron
                          href={`${entityRoute}/${log.entityId}`}
                          label={`View ${log.entityType.toLowerCase()}`}
                        />
                      ) : (
                        <TableCell className="w-[34px]" />
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <ul className="md:hidden">
            {logs.map((log) => {
              const ActionIcon = ACTION_ICONS[log.action] ?? History;
              const entityRoute = ENTITY_ROUTES[log.entityType];
              const who = log.user.name ?? log.user.email;

              return (
                <li
                  key={log.id}
                  className="flex items-center gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-[13px] first:border-t-0 sm:px-[22px]"
                >
                  <Face name={who} seed={log.user.id} />

                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] leading-[1.4] text-foreground [overflow-wrap:anywhere]">
                      <span className="font-[620] tracking-[-0.012em]">{who}</span>{" "}
                      {getActionLabel(log.action, log.entityType)}
                    </p>
                    <p className="mt-[3px] flex items-center gap-1.5 text-[12px] text-muted-foreground">
                      <ActionIcon className="size-3.5 shrink-0" aria-hidden />
                      {formatDistanceToNow(new Date(log.createdAt), { addSuffix: true })}
                    </p>
                  </div>

                  <Badge variant={ENTITY_TONES[log.entityType] ?? "grey"} className="shrink-0">
                    {log.entityType}
                  </Badge>

                  {entityRoute && log.action !== "deleted" ? (
                    <RowOpen
                      href={`${entityRoute}/${log.entityId}`}
                      label={`View ${log.entityType.toLowerCase()}`}
                    />
                  ) : (
                    <span aria-hidden className="size-7 shrink-0 max-sm:hidden" />
                  )}
                </li>
              );
            })}
          </ul>
          </>
        )}
      </ListBody>

      {/* Pagination */}
      {pagination && pagination.totalPages > 1 && (
        <ListPager
          summary={`Page ${pagination.page} of ${pagination.totalPages} · ${pagination.total} entries`}
          page={pagination.page}
          pageCount={pagination.totalPages}
          onPage={(to) => fetchLogs(to)}
          pending={isLoading}
        />
      )}
    </ListCard>
  );
}
