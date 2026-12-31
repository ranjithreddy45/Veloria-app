"use client";

import { useState, useEffect, useCallback } from "react";
import { AlertTriangle } from "lucide-react";
import { LOOK_CARD } from "@/lib/ui/workspace-look";
import { WhatsAppStats } from "./whatsapp-stats";
import { ConversationList } from "./conversation-list";
import { InboxChatView } from "./inbox-chat-view";
import { WhatsAppEmptyState } from "./whatsapp-empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import {
  getConversationsList,
  type ConversationSummary,
  type WhatsAppStatsData,
} from "@/actions/whatsapp.actions";

// ============================================================
// WhatsApp Inbox — Main Container
// ============================================================

interface WhatsAppInboxProps {
  initialConversations: ConversationSummary[];
  initialStats: WhatsAppStatsData | null;
}

export function WhatsAppInbox({
  initialConversations,
  initialStats,
}: WhatsAppInboxProps) {
  const [conversations, setConversations] =
    useState<ConversationSummary[]>(initialConversations);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [showChat, setShowChat] = useState(false);

  // Find the selected conversation
  const selectedConversation = conversations.find(
    (c) => c.contactId === selectedContactId
  );

  // Refresh conversations list
  const refreshConversations = useCallback(async () => {
    const result = await getConversationsList();
    if (result.success && result.data) {
      setConversations(result.data);
    }
  }, []);

  // Poll conversations every 15s
  useEffect(() => {
    const interval = setInterval(refreshConversations, 15000);
    return () => clearInterval(interval);
  }, [refreshConversations]);

  // Handle conversation selection
  function handleSelect(contactId: string) {
    setSelectedContactId(contactId);
    setShowChat(true);
  }

  // Handle back (mobile)
  function handleBack() {
    setShowChat(false);
    setSelectedContactId(null);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="WhatsApp"
        help={<PageHelp id="whatsapp" />}
        description="WhatsApp conversations with your contacts."
      />

      {/* Integration status note: explain mysterious failures up front. */}
      {initialStats && !initialStats.configured && (
        <div className="flex items-start gap-2 rounded-[12px] border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-medium">WhatsApp Business API is not set up</p>
            <p className="text-xs text-amber-700 dark:text-amber-400/90">
              Messages can&apos;t send until credentials are set up in Settings →
              Integrations → WhatsApp. Outgoing messages will be recorded as
              failed with the reason shown on each message.
            </p>
          </div>
        </div>
      )}

      {/* Stats */}
      <WhatsAppStats stats={initialStats} />

      {/* Inbox Panel */}
      <div className={`overflow-hidden ${LOOK_CARD}`}>
        <div className="h-[calc(100vh-320px)] min-h-[500px] overflow-hidden">
          {/* Desktop: side-by-side. Flex + min-h-0 so each pane fills the CARD
              height and the chat's messages area bounds to the viewport (a grid's
              auto row sizes to the unbounded conversation list and overflows). */}
          <div className="hidden h-full min-h-0 md:flex">
            <div className="w-[360px] shrink-0 min-h-0 overflow-hidden">
              <ConversationList
                conversations={conversations}
                selectedContactId={selectedContactId}
                onSelect={handleSelect}
              />
            </div>
            <div className="min-w-0 min-h-0 flex-1 overflow-hidden">
              {selectedConversation ? (
                <InboxChatView
                  key={selectedConversation.contactId}
                  conversation={selectedConversation}
                />
              ) : (
                <WhatsAppEmptyState />
              )}
            </div>
          </div>

          {/* Mobile: stacked */}
          <div className="h-full min-h-0 overflow-hidden md:hidden">
            {showChat && selectedConversation ? (
              <InboxChatView
                key={selectedConversation.contactId}
                conversation={selectedConversation}
                onBack={handleBack}
              />
            ) : (
              <ConversationList
                conversations={conversations}
                selectedContactId={selectedContactId}
                onSelect={handleSelect}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
