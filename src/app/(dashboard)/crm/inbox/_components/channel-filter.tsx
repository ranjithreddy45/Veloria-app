"use client";

// ============================================================
// ChannelFilter — the channel switch at the top of the inbox's card
// (All | Call | Email | WhatsApp | SMS | Note).
// Updates the ?channel= search param (server re-renders the feed).
// ============================================================

import { useRouter, useSearchParams } from "next/navigation";
import { ViewTabs } from "@/components/ui/view-tabs";

const OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "CALL", label: "Call" },
  { value: "EMAIL", label: "Email" },
  { value: "WHATSAPP", label: "WhatsApp" },
  { value: "SMS", label: "SMS" },
  { value: "NOTE", label: "Note" },
];

export function ChannelFilter({ active }: { active: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  function select(value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set("channel", value);
    else params.delete("channel");
    router.push(`?${params.toString()}`);
  }

  return (
    <ViewTabs
      variant="segment"
      label="Recent activity by channel"
      value={active}
      onValueChange={select}
      options={OPTIONS}
      className="shrink"
    />
  );
}
