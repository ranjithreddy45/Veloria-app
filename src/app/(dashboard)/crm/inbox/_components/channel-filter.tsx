"use client";

// ============================================================
// ChannelFilter — the channel tabs at the top of the inbox's list card.
// Updates the ?channel= search param (server re-renders the feed).
// ============================================================

import { useRouter, useSearchParams } from "next/navigation";
import { ListTab, ListTabs } from "@/components/ui/list-card";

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

  // The tab row of the inbox's list card.
  return (
    <ListTabs label="Recent activity by channel">
      {OPTIONS.map((opt) => (
        <ListTab key={opt.value || "all"} active={active === opt.value} onClick={() => select(opt.value)}>
          {opt.label}
        </ListTab>
      ))}
    </ListTabs>
  );
}
