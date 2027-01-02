import type { Hue } from "@/components/shared/status-pill";
import { INDIA_TZ } from "@/lib/india-time";

export const STATUS_LABEL: Record<string, string> = {
  PLANNED: "Planned",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
};

export function statusHue(status: string): Hue {
  switch (status) {
    case "PLANNED":
      return "slate";
    case "IN_PROGRESS":
      return "amber";
    case "COMPLETED":
      return "emerald";
    default:
      return "neutral";
  }
}

export function fmtEventDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: INDIA_TZ,
  });
}
