"use client";

import { useState, useCallback, useEffect, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertCircle, BellOff, CheckCircle2, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard, ListSearch, ListToolbar } from "@/components/ui/list-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import {
  updateNotificationPreferences,
  type NotificationPreference,
} from "@/actions/notification-settings.actions";

// ============================================================
// Notification Settings Client Component
// ============================================================

const STORAGE_KEY = "veloria_notification_preferences";

interface NotificationSettingsProps {
  initialPreferences: NotificationPreference[];
  /** The "?" beside the page title (built on the server page). */
  help?: ReactNode;
}

export function NotificationSettings({
  initialPreferences,
  help,
}: NotificationSettingsProps) {
  const [preferences, setPreferences] =
    useState<NotificationPreference[]>(initialPreferences);
  // What the server holds: the starting point, then each successful save.
  // "Discard" goes back to it, and the change count is measured against it.
  const [saved, setSaved] = useState<NotificationPreference[]>(initialPreferences);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");

  // The server copy is the only source of truth (it is what the email
  // senders read). An older browser-saved copy used to override it here and
  // could quietly switch an email back on; clear that leftover.
  useEffect(() => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore localStorage errors
    }
  }, []);

  const handleToggle = useCallback(
    (key: string, channel: "emailEnabled" | "smsEnabled", value: boolean) => {
      setPreferences((prev) =>
        prev.map((p) => (p.key === key ? { ...p, [channel]: value } : p))
      );
    },
    []
  );

  async function handleSave() {
    setSaving(true);
    try {
      const result = await updateNotificationPreferences(preferences);

      if (result.success) {
        setSaved(preferences);
        toast.success("Notification preferences saved");
      } else {
        toast.error(result.error || "Failed to save preferences");
      }
    } catch {
      toast.error("An error occurred while saving preferences");
    } finally {
      setSaving(false);
    }
  }

  const emailCount = preferences.filter((p) => p.emailEnabled).length;
  const smsCount = preferences.filter((p) => p.smsEnabled).length;

  // One change = one tick that differs from what is saved.
  const savedByKey = new Map(saved.map((p) => [p.key, p]));
  const changes = preferences.reduce((n, p) => {
    const was = savedByKey.get(p.key);
    if (!was) return n;
    return n + (was.emailEnabled !== p.emailEnabled ? 1 : 0) + (was.smsEnabled !== p.smsEnabled ? 1 : 0);
  }, 0);
  const dirty = changes > 0;

  const q = query.trim().toLowerCase();
  const shown = q
    ? preferences.filter((p) => p.label.toLowerCase().includes(q) || p.description.toLowerCase().includes(q))
    : preferences;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Notifications"
        help={help}
        description="Choose email and SMS alerts separately for each type of event."
      >
        <Button variant="outline" onClick={() => setPreferences(saved)} disabled={saving || !dirty}>
          Discard
        </Button>
        <Button onClick={handleSave} disabled={saving || !dirty}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : null}
          {saving ? "Saving..." : "Save changes"}
        </Button>
      </PageHeader>

      {/* SMS Placeholder Notice */}
      <div className="flex items-start gap-3 rounded-[13px] border border-amber-300/60 bg-amber-50 px-[15px] py-3 dark:border-amber-500/25 dark:bg-amber-950/30 sm:rounded-[15px] sm:px-[22px]">
        <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
        <div className="min-w-0">
          <p className="text-[13.5px] font-[620] text-amber-900 dark:text-amber-200">
            SMS is in placeholder mode
          </p>
          <p className="mt-0.5 text-[13px] leading-snug text-amber-900/85 dark:text-amber-200/80">
            SMS messages are currently logged to the console. Connect a provider
            like Twilio to send real SMS notifications.
          </p>
        </div>
      </div>

      {/* Preferences: one list card */}
      <ListCard>
        <ListToolbar
          end={
            <>
              <Badge variant="grey">{emailCount} email{emailCount !== 1 ? "s" : ""} active</Badge>
              <Badge variant="grey">{smsCount} SMS active</Badge>
              <span
                role="status"
                className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground md:ml-1.5"
              >
                {dirty ? (
                  <span className="font-[600] text-primary">
                    {changes} {changes === 1 ? "change" : "changes"} not saved
                  </span>
                ) : (
                  <>
                    <CheckCircle2 aria-hidden className="size-4 text-emerald-600 dark:text-emerald-400" />
                    All changes saved
                  </>
                )}
              </span>
            </>
          }
        >
          <ListSearch
            placeholder="Search events"
            aria-label="Search events"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </ListToolbar>
        <ListBody>
          {shown.length === 0 ? (
            <EmptyState
              icon={<BellOff />}
              title={q ? `No event matches "${query.trim()}"` : "No notification types yet"}
              description={
                q
                  ? "Try a shorter word, or clear the search to see every event."
                  : "When the app has alerts you can choose, they show here."
              }
              action={q ? <Button variant="outline" onClick={() => setQuery("")}>Clear search</Button> : undefined}
            />
          ) : (
            <Table className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead className="w-[72px] sm:w-[22%]">Email</TableHead>
                  <TableHead className="w-[72px] sm:w-[22%]">SMS</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((pref) => (
                  <TableRow key={pref.key}>
                    <TableCell className="whitespace-normal">
                      <span className={LOOK_ROW_NAME}>{pref.label}</span>
                      <span className={LOOK_ROW_SUB}>{pref.description}</span>
                    </TableCell>
                    <TableCell>
                      <span className="flex items-center">
                        <Checkbox
                          className="size-[22px] rounded-[6px]"
                          checked={pref.emailEnabled}
                          onCheckedChange={(checked) =>
                            handleToggle(pref.key, "emailEnabled", checked === true)
                          }
                          aria-label={`Email for ${pref.label}`}
                        />
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="flex items-center">
                        <Checkbox
                          className="size-[22px] rounded-[6px]"
                          checked={pref.smsEnabled}
                          onCheckedChange={(checked) =>
                            handleToggle(pref.key, "smsEnabled", checked === true)
                          }
                          aria-label={`SMS for ${pref.label}`}
                        />
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ListBody>
      </ListCard>
    </div>
  );
}
