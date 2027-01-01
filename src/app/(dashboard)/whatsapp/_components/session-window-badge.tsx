"use client";

import { Badge } from "@/components/ui/badge";

// ============================================================
// Session Window Badge: the 24-hour WhatsApp customer-service window.
// ------------------------------------------------------------
// Pure presentational. Teal "24-hour window · Xh Ym left" when free-text is
// allowed; gold "Window closed · templates only" otherwise. Driven by the
// session-window state returned from getConsoleThread.
// ============================================================

export interface SessionWindowBadgeState {
  sessionOpen: boolean;
  sessionExpiresAt: string | null;
  lastInboundAt: string | null;
  minutesRemaining: number;
}

function formatRemaining(minutes: number): string {
  if (minutes <= 0) return "0m";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h <= 0) return `${m}m`;
  return `${h}h ${m}m`;
}

export function SessionWindowBadge({
  state,
  className,
}: {
  state: SessionWindowBadgeState | null;
  className?: string;
}) {
  if (!state) return null;

  if (state.sessionOpen) {
    return (
      <Badge
        variant="teal"
        dot
        className={className}
        title="The 24-hour WhatsApp window is open: you can reply in your own words."
      >
        24-hour window · {formatRemaining(state.minutesRemaining)} left
      </Badge>
    );
  }

  return (
    <Badge
      variant="gold"
      dot
      className={className}
      title="The 24-hour WhatsApp window has closed: only approved templates can be sent."
    >
      Window closed · templates only
    </Badge>
  );
}
