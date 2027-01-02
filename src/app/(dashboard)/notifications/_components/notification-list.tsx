"use client";

import { useState, useCallback, useTransition } from "react";
import Link from "next/link";
import { formatDistanceToNow, format } from "date-fns";
import {
  Bell,
  CheckCheck,
  CalendarCheck,
  CreditCard,
  FileText,
  CheckSquare,
  UserPlus,
  Trophy,
  XCircle,
  Info,
  AlertTriangle,
  Trash2,
  Eye,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/ui/empty-state";
import {
  LIST_STEP,
  ListBody,
  ListCard,
  ListFooter,
  ListTab,
  ListTabs,
  listToolClass,
} from "@/components/ui/list-card";
import { cn } from "@/lib/utils";
import { istWallClock } from "@/lib/india-time";
import {
  markAsRead,
  markAllAsRead,
  deleteNotification,
  getNotifications,
  type NotificationItem,
} from "@/actions/notification.actions";
import type { NotificationType } from "@prisma/client";

// ============================================================
// Notification icon map
// ============================================================

const NOTIFICATION_ICONS: Record<
  NotificationType,
  { icon: typeof Bell; color: string; bg: string }
> = {
  BOOKING_CREATED: {
    icon: CalendarCheck,
    color: "text-blue-600 dark:text-blue-400",
    bg: "bg-blue-50 dark:bg-blue-950/40",
  },
  BOOKING_UPDATED: {
    icon: CalendarCheck,
    color: "text-indigo-600 dark:text-indigo-400",
    bg: "bg-indigo-50 dark:bg-indigo-950/40",
  },
  BOOKING_CANCELLED: {
    icon: XCircle,
    color: "text-red-600 dark:text-red-400",
    bg: "bg-red-50 dark:bg-red-950/40",
  },
  PAYMENT_RECEIVED: {
    icon: CreditCard,
    color: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-50 dark:bg-emerald-950/40",
  },
  PAYMENT_OVERDUE: {
    icon: AlertTriangle,
    color: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-50 dark:bg-amber-950/40",
  },
  INVOICE_SENT: {
    icon: FileText,
    color: "text-blue-600 dark:text-blue-400",
    bg: "bg-blue-50 dark:bg-blue-950/40",
  },
  TASK_ASSIGNED: {
    icon: CheckSquare,
    color: "text-purple-600 dark:text-purple-400",
    bg: "bg-purple-50 dark:bg-purple-950/40",
  },
  TASK_OVERDUE: {
    icon: AlertTriangle,
    color: "text-red-600 dark:text-red-400",
    bg: "bg-red-50 dark:bg-red-950/40",
  },
  LEAD_ASSIGNED: {
    icon: UserPlus,
    color: "text-cyan-600 dark:text-cyan-400",
    bg: "bg-cyan-50 dark:bg-cyan-950/40",
  },
  DEAL_WON: {
    icon: Trophy,
    color: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-50 dark:bg-emerald-950/40",
  },
  DEAL_LOST: {
    icon: XCircle,
    color: "text-red-600 dark:text-red-400",
    bg: "bg-red-50 dark:bg-red-950/40",
  },
  SYSTEM: {
    icon: Info,
    color: "text-muted-foreground",
    bg: "bg-muted",
  },
  TASK_ESCALATED: {
    icon: AlertTriangle,
    color: "text-red-600 dark:text-red-400",
    bg: "bg-red-50 dark:bg-red-950/40",
  },
  ESCALATION_ACKNOWLEDGED: {
    icon: CheckSquare,
    color: "text-orange-600 dark:text-orange-400",
    bg: "bg-orange-50 dark:bg-orange-950/40",
  },
  REFERRAL_CONVERTED: {
    icon: Trophy,
    color: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-50 dark:bg-emerald-950/40",
  },
  REFERRAL_REWARD_APPROVED: {
    icon: CreditCard,
    color: "text-green-600 dark:text-green-400",
    bg: "bg-green-50 dark:bg-green-950/40",
  },
  PERFORMANCE_BADGE_EARNED: {
    icon: Trophy,
    color: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-50 dark:bg-amber-950/40",
  },
  SLA_WARNING: {
    icon: AlertTriangle,
    color: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-50 dark:bg-amber-950/40",
  },
  EXECUTION_TASK_BLOCKED: {
    icon: XCircle,
    color: "text-red-600 dark:text-red-400",
    bg: "bg-red-50 dark:bg-red-950/40",
  },
  INVITATION_SENT: {
    icon: Bell,
    color: "text-indigo-600 dark:text-indigo-400",
    bg: "bg-indigo-50 dark:bg-indigo-950/40",
  },
  RSVP_RECEIVED: {
    icon: CheckSquare,
    color: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-50 dark:bg-emerald-950/40",
  },
  REMINDER_FAILED: {
    icon: AlertTriangle,
    color: "text-red-600 dark:text-red-400",
    bg: "bg-red-50 dark:bg-red-950/40",
  },
  VENDOR_WORK_ORDER_SENT: { icon: FileText, color: "text-blue-600 dark:text-blue-400", bg: "bg-blue-50 dark:bg-blue-950/40" },
  VENDOR_CONFIRMATION_REMINDER: { icon: AlertTriangle, color: "text-amber-600 dark:text-amber-400", bg: "bg-amber-50 dark:bg-amber-950/40" },
  ADVANCE_PAYMENT_RELEASED: { icon: CreditCard, color: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-50 dark:bg-emerald-950/40" },
  VENDOR_SLA_BREACH: { icon: AlertTriangle, color: "text-red-600 dark:text-red-400", bg: "bg-red-50 dark:bg-red-950/40" },
  SERVICES_NOT_LOCKED: { icon: AlertTriangle, color: "text-amber-600 dark:text-amber-400", bg: "bg-amber-50 dark:bg-amber-950/40" },
  PROPERTY_CHECKLIST_DUE: { icon: CheckSquare, color: "text-purple-600 dark:text-purple-400", bg: "bg-purple-50 dark:bg-purple-950/40" },
  REVIEW_POINTS_VERIFIED: { icon: Trophy, color: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-50 dark:bg-emerald-950/40" },
  REVIEW_POINTS_PAYOUT_DUE: { icon: CreditCard, color: "text-green-600 dark:text-green-400", bg: "bg-green-50 dark:bg-green-950/40" },
};

// ============================================================
// Safe text rendering
// ============================================================

// Defensive coercion for notification text fields. Content is already rendered
// as React text children (auto-escaped — no dangerouslySetInnerHTML anywhere),
// so DOM XSS is not possible. This guards the residual cases: non-string values
// slipping through the RPC type, control characters, and unbounded length that
// could break layout or be abused for spoofing.
function safeText(value: unknown, maxLength = 500): string {
  if (typeof value !== "string") return "";
  // Strip ASCII control chars (except tab/newline) that could affect rendering.
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  return cleaned.length > maxLength
    ? `${cleaned.slice(0, maxLength)}…`
    : cleaned;
}

// ============================================================
// Types
// ============================================================

interface NotificationListProps {
  initialNotifications: NotificationItem[];
  userId: string;
  total: number;
  totalUnread: number;
}

type FilterTab = "all" | "unread";

// ============================================================
// NotificationList Component
// ============================================================

export function NotificationList({
  initialNotifications,
  userId,
  total,
  totalUnread,
}: NotificationListProps) {
  const [notifications, setNotifications] = useState(initialNotifications);
  const [globalTotal, setGlobalTotal] = useState(total);
  const [globalUnread, setGlobalUnread] = useState(totalUnread);
  const [filter, setFilter] = useState<FilterTab>("all");
  const [isPending, startTransition] = useTransition();
  const [isLoading, setIsLoading] = useState(false);
  const [page, setPage] = useState(1);
  const perPage = 15;
  const totalPages = Math.max(1, Math.ceil(globalTotal / perPage));

  const filteredNotifications =
    filter === "unread"
      ? notifications.filter((n) => !n.isRead)
      : notifications;

  // Mark single as read/unread toggle
  const handleToggleRead = useCallback(
    (notificationId: string) => {
      startTransition(async () => {
        // Snapshot for rollback, then apply optimistic update.
        const snapshot = notifications;
        const snapshotUnread = globalUnread;
        setNotifications((prev) =>
          prev.map((n) =>
            n.id === notificationId ? { ...n, isRead: true } : n
          )
        );
        setGlobalUnread((prev) => Math.max(0, prev - 1));
        
        try {
          await markAsRead(notificationId);
        } catch (err) {
          // Server rejected (e.g. Unauthorized / Not found) — revert UI.
          setNotifications(snapshot);
          setGlobalUnread(snapshotUnread);
          toast.error(
            err instanceof Error
              ? err.message
              : "Could not mark notification as read"
          );
        }
      });
    },
    [notifications, globalUnread]
  );

  // Mark all as read
  const handleMarkAllAsRead = useCallback(() => {
    startTransition(async () => {
      const snapshot = notifications;
      const snapshotUnread = globalUnread;
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setGlobalUnread(0);
      try {
        await markAllAsRead(userId);
      } catch (err) {
        setNotifications(snapshot);
        setGlobalUnread(snapshotUnread);
        toast.error(
          err instanceof Error
            ? err.message
            : "Could not mark all notifications as read"
        );
      }
    });
  }, [userId, notifications, globalUnread]);

  // Delete notification
  const handleDelete = useCallback(
    (notificationId: string) => {
      startTransition(async () => {
        const snapshot = notifications;
        const snapshotTotal = globalTotal;
        const snapshotUnread = globalUnread;
        
        const target = notifications.find((n) => n.id === notificationId);
        const isTargetUnread = target ? !target.isRead : false;

        setNotifications((prev) =>
          prev.filter((n) => n.id !== notificationId)
        );
        setGlobalTotal((prev) => Math.max(0, prev - 1));
        if (isTargetUnread) {
          setGlobalUnread((prev) => Math.max(0, prev - 1));
        }

        try {
          await deleteNotification(notificationId);
        } catch (err) {
          setNotifications(snapshot);
          setGlobalTotal(snapshotTotal);
          setGlobalUnread(snapshotUnread);
          toast.error(
            err instanceof Error
              ? err.message
              : "Could not delete notification"
          );
        }
      });
    },
    [notifications, globalTotal, globalUnread]
  );

  const loadPage = useCallback(async (targetPage: number) => {
    if (targetPage === page || targetPage < 1 || targetPage > totalPages) return;
    setIsLoading(true);
    try {
      const res = await getNotifications(userId, {
        limit: perPage,
        offset: (targetPage - 1) * perPage,
        unreadOnly: filter === "unread"
      });
      setNotifications(res.notifications);
      if (filter === "all") {
        setGlobalTotal(res.total);
      } else {
        setGlobalUnread(res.total);
      }
      setPage(targetPage);
    } catch (err) {
      toast.error("Failed to load notifications");
    } finally {
      setIsLoading(false);
    }
  }, [page, totalPages, userId, filter]);

  // When filter changes, reset to page 1 and reload
  const handleFilterChange = (newFilter: FilterTab) => {
    if (newFilter === filter) return;
    setFilter(newFilter);
    setPage(1);
    startTransition(async () => {
      setIsLoading(true);
      try {
        const res = await getNotifications(userId, {
          limit: perPage,
          offset: 0,
          unreadOnly: newFilter === "unread"
        });
        setNotifications(res.notifications);
      } catch (err) {
        toast.error("Failed to apply filter");
      } finally {
        setIsLoading(false);
      }
    });
  };

  const shownTotal = filter === "unread" ? globalUnread : globalTotal;
  // A small text button inside a row: 40px tall on a phone, 32px on a laptop.
  const rowAction =
    "inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 md:h-8";

  return (
    <ListCard>
      {/* Tabs first, then the rows, then the pages: one card, as on Leads. */}
      <ListTabs
        label="Notifications to show"
        end={
          globalUnread > 0 ? (
            <button
              type="button"
              className={listToolClass(false, "disabled:pointer-events-none disabled:opacity-50 md:h-[34px]")}
              onClick={handleMarkAllAsRead}
              disabled={isPending}
            >
              <CheckCheck className="size-4 text-primary" aria-hidden />
              Mark all as read
            </button>
          ) : null
        }
      >
        <ListTab active={filter === "all"} count={globalTotal} onClick={() => handleFilterChange("all")}>
          All
        </ListTab>
        <ListTab active={filter === "unread"} count={globalUnread} onClick={() => handleFilterChange("unread")}>
          Unread
        </ListTab>
      </ListTabs>

      <ListBody className="md:border-t-0" aria-busy={isLoading}>
        {filteredNotifications.length === 0 ? (
          <EmptyState
            icon={<Bell />}
            title={filter === "unread" ? "No unread notifications" : "No notifications yet"}
            description={
              filter === "unread"
                ? "You're all caught up!"
                : "Notifications will appear here when there's activity"
            }
          />
        ) : (
          <ul className="divide-y divide-border">
            {filteredNotifications.map((notification) => {
              const iconConfig =
                NOTIFICATION_ICONS[notification.type] ||
                NOTIFICATION_ICONS.SYSTEM;
              const Icon = iconConfig.icon;

              return (
                <li
                  key={notification.id}
                  className={cn(
                    "group relative flex items-start gap-3 py-4 transition-colors max-md:-mx-1 max-md:rounded-xl max-md:px-1 md:gap-4 md:px-5",
                    notification.isRead ? "hover:bg-muted/40" : "bg-primary/5 hover:bg-primary/10"
                  )}
                >
                  {/* Icon */}
                  <div
                    className={cn(
                      "mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full",
                      iconConfig.bg
                    )}
                  >
                    <Icon className={cn("size-4", iconConfig.color)} aria-hidden />
                  </div>

                  {/* Content */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p
                          className={cn(
                            "break-words text-[13.5px] font-semibold",
                            notification.isRead ? "text-foreground/80" : "text-foreground"
                          )}
                        >
                          {safeText(notification.title, 200)}
                        </p>
                        <p className="mt-1 break-words text-[13px] leading-relaxed text-muted-foreground">
                          {safeText(notification.message, 500)}
                        </p>
                      </div>
                      {!notification.isRead && (
                        <div className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" role="img" />
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground">
                      <span>
                        {formatDistanceToNow(new Date(notification.createdAt), { addSuffix: true })}
                      </span>
                      <span aria-hidden>&middot;</span>
                      <span>
                        {format(istWallClock(notification.createdAt), "MMM d, yyyy 'at' h:mm a")}
                      </span>
                    </div>

                    {/* Action buttons */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {notification.actionUrl && (
                        <Link
                          href={notification.actionUrl}
                          className={`${rowAction} border border-border bg-card text-foreground hover:border-primary hover:text-primary`}
                        >
                          View details
                        </Link>
                      )}
                      {!notification.isRead && (
                        <button
                          type="button"
                          className={`${rowAction} text-muted-foreground hover:bg-muted hover:text-foreground`}
                          onClick={() => handleToggleRead(notification.id)}
                          disabled={isPending}
                        >
                          <Eye className="size-3.5" aria-hidden />
                          Mark as read
                        </button>
                      )}
                      <button
                        type="button"
                        className={`${rowAction} text-destructive/80 hover:bg-destructive/10 hover:text-destructive`}
                        onClick={() => handleDelete(notification.id)}
                        disabled={isPending}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                        Delete
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </ListBody>

      {/* Pages */}
      {filteredNotifications.length > 0 && totalPages > 1 && (
        <ListFooter>
          <span className="mr-auto whitespace-nowrap tabular-nums max-sm:w-full">
            {Math.min((page - 1) * perPage + 1, shownTotal)}–{Math.min(page * perPage, shownTotal)} of {shownTotal} notifications
          </span>
          <button
            type="button"
            className={LIST_STEP}
            disabled={page === 1 || isLoading}
            onClick={() => loadPage(page - 1)}
            aria-label="Previous page"
            title="Previous page"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>

          {Array.from({ length: Math.min(5, totalPages) }).map((_, i) => {
            // Logic to show a sliding window of pages around current page
            let pageNum = i + 1;
            if (totalPages > 5) {
              if (page > 3 && page < totalPages - 1) {
                pageNum = page - 2 + i;
              } else if (page >= totalPages - 1) {
                pageNum = totalPages - 4 + i;
              }
            }

            const isActive = pageNum === page;
            return (
              <button
                key={pageNum}
                type="button"
                onClick={() => loadPage(pageNum)}
                disabled={isLoading}
                aria-label={`Page ${pageNum}`}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "inline-grid size-10 shrink-0 place-items-center rounded-lg text-[13px] font-semibold tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 md:size-[34px]",
                  isActive ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {pageNum}
              </button>
            );
          })}

          {totalPages > 5 && page < totalPages - 2 && (
            <span className="mx-0.5 text-muted-foreground" aria-hidden>…</span>
          )}

          <button
            type="button"
            className={LIST_STEP}
            disabled={page === totalPages || isLoading}
            onClick={() => loadPage(page + 1)}
            aria-label="Next page"
            title="Next page"
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </ListFooter>
      )}
    </ListCard>
  );
}
