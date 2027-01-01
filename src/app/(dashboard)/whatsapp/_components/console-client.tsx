"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { LOOK_CARD, LOOK_LINK } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { ConversationList } from "./conversation-list";
import { InboxChatView } from "./inbox-chat-view";
import { WhatsAppEmptyState } from "./whatsapp-empty-state";
import { CopilotPanel } from "./copilot-panel";
import {
  SessionWindowBadge,
  type SessionWindowBadgeState,
} from "./session-window-badge";
import {
  getConversationsList,
  type ConversationSummary,
} from "@/actions/whatsapp.actions";
import { getConsoleThread } from "@/actions/whatsapp-console.actions";

// ============================================================
// WhatsApp Console (client) — list rail + existing chat view + co-pilot.
// ------------------------------------------------------------
// Additive route at /whatsapp/console. Reuses ConversationList + InboxChatView
// verbatim and layers the new SessionWindowBadge (header) + CopilotPanel
// (above the composer area) on top, driven by getConsoleThread's session-window
// state. Keeps the live /whatsapp inbox untouched.
// ============================================================

interface ConsoleClientProps {
  initialConversations: ConversationSummary[];
}

export function ConsoleClient({ initialConversations }: ConsoleClientProps) {
  const [conversations, setConversations] =
    useState<ConversationSummary[]>(initialConversations);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(
    null
  );
  const [showChat, setShowChat] = useState(false);
  const [sessionState, setSessionState] =
    useState<SessionWindowBadgeState | null>(null);
  const [threadRefreshKey, setThreadRefreshKey] = useState(0);

  const selectedConversation = conversations.find(
    (c) => c.contactId === selectedContactId
  );

  const refreshConversations = useCallback(async () => {
    const result = await getConversationsList();
    if (result.success && result.data) {
      setConversations(result.data);
    }
  }, []);

  // Load the session-window state for the selected contact (drives the badge +
  // the co-pilot free-text hint). Refetched on selection + after a send.
  const loadSessionState = useCallback(async () => {
    if (!selectedContactId) {
      setSessionState(null);
      return;
    }
    const result = await getConsoleThread(selectedContactId);
    if (result.success && result.data) {
      const data = result.data as {
        sessionWindow: SessionWindowBadgeState;
      };
      setSessionState(data.sessionWindow);
    }
  }, [selectedContactId]);

  useEffect(() => {
    loadSessionState();
  }, [loadSessionState, threadRefreshKey]);

  // Keep the list rail fresh.
  useEffect(() => {
    const interval = setInterval(refreshConversations, 15000);
    return () => clearInterval(interval);
  }, [refreshConversations]);

  function handleSelect(contactId: string) {
    setSelectedContactId(contactId);
    setShowChat(true);
  }

  function handleBack() {
    setShowChat(false);
    setSelectedContactId(null);
  }

  // After a co-pilot send, refresh the thread (InboxChatView remounts via key)
  // and the session state so the badge ticks correctly.
  function handleCopilotSent() {
    setThreadRefreshKey((k) => k + 1);
    refreshConversations();
  }

  const sessionOpen = sessionState?.sessionOpen ?? false;

  function renderChat(onBack?: () => void) {
    if (!selectedConversation) return <WhatsAppEmptyState />;
    // The 24-hour window, from the server. It sits under the chat's header,
    // in place of the chat view's own strip.
    const windowStrip = (
      <div className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-[color:var(--look-rule,var(--border))] px-3 py-2 sm:px-[22px]">
        <SessionWindowBadge state={sessionState} />
        <span className="text-[12px] text-muted-foreground">
          {!sessionState
            ? "Checking the 24-hour window…"
            : sessionState.sessionOpen
              ? "You can reply in your own words."
              : "Use a template to start the conversation again."}
        </span>
      </div>
    );
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-hidden">
          <InboxChatView
            key={`${selectedConversation.contactId}-${threadRefreshKey}`}
            conversation={selectedConversation}
            onBack={onBack}
            sessionSlot={windowStrip}
          />
        </div>
        {/* Co-pilot near the composer. Capped + scrollable so a long set of AI
            drafts can never push the chat/composer off-screen. */}
        <div className="max-h-[45%] shrink-0 overflow-y-auto border-t border-[color:var(--look-rule,var(--border))] px-3 py-3 sm:px-[22px]">
          <CopilotPanel
            contactId={selectedConversation.contactId}
            sessionOpen={sessionOpen}
            onSent={handleCopilotSent}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="WhatsApp Console"
        help={<PageHelp id="whatsapp" />}
        description="Draft replies with the AI co-pilot, with the 24-hour window in view."
      >
        <Link href="/whatsapp" className={`${LOOK_LINK} min-h-10 text-[13.5px]`}>
          Message delivery
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </PageHeader>

      <div className={`overflow-hidden ${LOOK_CARD}`}>
        <div className="h-[calc(100vh-260px)] min-h-[520px] overflow-hidden">
          {/* Desktop: side-by-side. Flex (not grid) so each pane fills the CARD
              height — a grid's implicit row is auto-sized to the (unbounded)
              conversation list, which made the chat's messages area overflow the
              card and hide the composer. min-h-0 lets the inner scroll areas
              bound to the viewport instead of expanding to content height. */}
          <div className="hidden h-full min-h-0 md:flex">
            <div className="w-[340px] shrink-0 min-h-0 overflow-hidden">
              <ConversationList
                conversations={conversations}
                selectedContactId={selectedContactId}
                onSelect={handleSelect}
              />
            </div>
            <div className="min-w-0 min-h-0 flex-1 overflow-hidden">
              {renderChat()}
            </div>
          </div>

          {/* Mobile: stacked */}
          <div className="h-full min-h-0 overflow-hidden md:hidden">
            {showChat && selectedConversation ? (
              renderChat(handleBack)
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
