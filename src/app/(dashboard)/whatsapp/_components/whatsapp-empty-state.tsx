"use client";

import { MessageCircle } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

// ============================================================
// WhatsApp Empty State: no conversation chosen yet
// ============================================================

export function WhatsAppEmptyState() {
  return (
    <EmptyState
      icon={<MessageCircle />}
      title="Choose a conversation"
      description="Pick a conversation from the list to read it and reply. To start a new one, send a WhatsApp message from the contact's page."
      className="h-full"
    />
  );
}
