"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { LOOK_CARD, LOOK_LINK, LOOK_TONES } from "@/lib/ui/workspace-look";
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
    <div className="space-y-5">
      <PageHeader
        title="WhatsApp"
        help={<PageHelp id="whatsapp" />}
        description="Review message delivery and respond to outstanding conversations."
      >
        <Link href="/whatsapp/console" className={`${LOOK_LINK} min-h-10 text-[13.5px]`}>
          Open console
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </PageHeader>

      {/* Integration status note: explain mysterious failures up front. */}
      {initialStats && !initialStats.configured && (
        <div role="status" className={`flex items-start gap-2.5 rounded-[13px] px-[15px] py-3 text-[13px] leading-snug sm:rounded-[15px] sm:px-[22px] ${LOOK_TONES.gold}`}>
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div>
            <p className="font-[650]">WhatsApp Business API is not set up</p>
            <p className="mt-0.5 text-[12.5px]">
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
            <div className="w-[340px] shrink-0 min-h-0 overflow-hidden">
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
