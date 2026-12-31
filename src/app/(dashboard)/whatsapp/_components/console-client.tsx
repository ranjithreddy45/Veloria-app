"use client";

import { useState, useEffect, useCallback } from "react";
import { AlertTriangle } from "lucide-react";
import { LOOK_CARD } from "@/lib/ui/workspace-look";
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
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        {/* Session-window strip (Weflux-style). A prominent amber banner when the
            24h window is closed; a subtle open-state pill otherwise. */}
        {sessionState && !sessionState.sessionOpen ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 dark:border-amber-900/50 dark:bg-amber-950/30">
            <span className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
              <AlertTriangle className="size-3.5 shrink-0" />
              24h window closed — use a template to re-engage.
            </span>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-2 border-b bg-muted/20 px-4 py-1.5">
            <SessionWindowBadge state={sessionState} />
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-hidden">
          <InboxChatView
            key={`${selectedConversation.contactId}-${threadRefreshKey}`}
            conversation={selectedConversation}
            onBack={onBack}
          />
        </div>
        {/* Co-pilot near the composer. Capped + scrollable so a long set of AI
            drafts can never push the chat/composer off-screen. */}
        <div className="max-h-[45%] shrink-0 overflow-y-auto border-t bg-background p-3">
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
    <div className="space-y-4">
      <PageHeader
        title="WhatsApp console"
        help={<PageHelp id="whatsapp" />}
        description="Two-way replies with an AI co-pilot and live 24h session-window tracking."
      />

      <div className={`overflow-hidden ${LOOK_CARD}`}>
        <div className="h-[calc(100vh-260px)] min-h-[520px] overflow-hidden">
          {/* Desktop: side-by-side. Flex (not grid) so each pane fills the CARD
              height — a grid's implicit row is auto-sized to the (unbounded)
              conversation list, which made the chat's messages area overflow the
              card and hide the composer. min-h-0 lets the inner scroll areas
              bound to the viewport instead of expanding to content height. */}
          <div className="hidden h-full min-h-0 md:flex">
            <div className="w-[360px] shrink-0 min-h-0 overflow-hidden">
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
