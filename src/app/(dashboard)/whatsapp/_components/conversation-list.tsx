"use client";

import { MessageCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Face, ListSearch, ListTab } from "@/components/ui/list-card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import type { ConversationSummary } from "@/actions/whatsapp.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { LOOK_ROW_SUB } from "@/lib/ui/workspace-look";

// ============================================================
// Conversation List: the left pane of the WhatsApp inbox and console
// (owner's design, 1 Jan 2027): search, All | Unreplied | Replied, then one
// row per person. The open conversation has the pale rose ground.
// ============================================================

interface ConversationListProps {
  conversations: ConversationSummary[];
  selectedContactId: string | null;
  onSelect: (contactId: string) => void;
}

type Tab = "all" | "unreplied" | "replied";

export function ConversationList({
  conversations,
  selectedContactId,
  onSelect,
}: ConversationListProps) {
  const [search, setSearch] = useRememberedState("conversation-list:search", "");
  const [tab, setTab] = useRememberedState<Tab>("conversation-list:tab", "all", {
    accept: (v) => v === "all" || v === "unreplied" || v === "replied",
  });

  // "Unreplied" = the customer sent the last message (mirrors Weflux's tab).
  const unrepliedCount = conversations.filter((c) => c.lastDirection === "INBOUND").length;
  // "Replied" = the last message is ours. A contact with no message at all is in neither.
  const isReplied = (c: ConversationSummary) => c.lastDirection === "OUTBOUND" && Boolean(c.lastMessageAt);
  const repliedCount = conversations.filter(isReplied).length;

  const filtered = conversations.filter((c) => {
    if (tab === "unreplied" && c.lastDirection !== "INBOUND") return false;
    if (tab === "replied" && !isReplied(c)) return false;
    if (!search) return true;
    const q = search.toLowerCase();
    return c.contactName.toLowerCase().includes(q) || c.contactPhone.includes(q);
  });

  return (
    <div className="flex h-full min-w-0 flex-col md:border-r md:border-[color:var(--look-rule,var(--border))]">
      {/* Title + count, search */}
      <div className="px-3 pt-3 sm:px-4 sm:pt-4">
        <div className="mb-2.5 flex items-baseline gap-2">
          <h2 className="text-[15px] font-[675] tracking-[-0.02em] text-foreground">Inbox</h2>
          <span className="text-[12px] text-muted-foreground">
            {conversations.length} {conversations.length === 1 ? "chat" : "chats"}
          </span>
        </div>
        <ListSearch
          placeholder="Find conversation"
          aria-label="Search conversations by name or phone"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="md:max-w-none"
        />
      </div>

      {/* All | Unreplied | Replied */}
      <div
        role="group"
        aria-label="Conversations by reply"
        className="flex items-center gap-1 overflow-x-auto border-b border-[color:var(--look-rule,var(--border))] px-3 py-2 [scrollbar-width:none] sm:px-4 [&::-webkit-scrollbar]:hidden"
      >
        {([
          { key: "all", label: "All", count: conversations.length },
          { key: "unreplied", label: "Unreplied", count: unrepliedCount },
          { key: "replied", label: "Replied", count: repliedCount },
        ] as const).map((t) => (
          <ListTab key={t.key} active={tab === t.key} count={t.count} onClick={() => setTab(t.key)}>
            {t.label}
          </ListTab>
        ))}
      </div>

      {/* Conversations */}
      <ScrollArea className="min-h-0 flex-1">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <MessageCircle className="size-6 text-muted-foreground/60" aria-hidden />
            <p className="text-[13px] leading-snug text-muted-foreground">
              {search
                ? "No conversation matches your search."
                : tab === "unreplied"
                  ? "Nobody is waiting for a reply."
                  : tab === "replied"
                    ? "No replied conversations yet."
                    : "No conversations yet. They show here when a customer writes, or when you message a contact."}
            </p>
          </div>
        ) : (
          <div>
            {filtered.map((conv) => {
              const open = selectedContactId === conv.contactId;
              const needsReply = conv.lastDirection === "INBOUND" && !open;
              const waitingFor =
                conv.lastDirection === "INBOUND" && conv.lastMessageAt
                  ? formatDistanceToNow(new Date(conv.lastMessageAt))
                  : null;
              return (
                <button
                  key={conv.contactId}
                  type="button"
                  onClick={() => onSelect(conv.contactId)}
                  aria-label={needsReply ? `${conv.contactName}, awaiting reply` : conv.contactName}
                  aria-current={open ? "true" : undefined}
                  className={cn(
                    "flex w-full min-w-0 items-start gap-[11px] border-b border-[color:var(--look-rule,var(--border))] px-3 py-3.5 text-left outline-none transition-colors hover:bg-[color:var(--look-hover,transparent)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 sm:px-4",
                    open && "bg-accent hover:bg-accent"
                  )}
                >
                  <Face name={conv.contactName} seed={conv.contactId} />
                  <span className="min-w-0 flex-1">
                    <span className="flex w-full min-w-0 items-center justify-between gap-2">
                      <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        {needsReply && <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />}
                        <span
                          className={cn(
                            "truncate text-[13.7px] leading-[1.4] tracking-[-0.012em] text-foreground",
                            needsReply ? "font-[700]" : "font-[620]"
                          )}
                        >
                          {conv.contactName}
                        </span>
                      </span>
                      {conv.lastMessageAt && (
                        <span
                          suppressHydrationWarning
                          className={cn(
                            "shrink-0 whitespace-nowrap text-[11.5px]",
                            needsReply ? "font-[620] text-primary" : "text-muted-foreground"
                          )}
                        >
                          {formatDistanceToNow(new Date(conv.lastMessageAt), { addSuffix: true })}
                        </span>
                      )}
                    </span>
                    <span className={cn(LOOK_ROW_SUB, "truncate", needsReply && "text-foreground/80")}>
                      {conv.lastDirection === "OUTBOUND" && <span className="mr-1">You:</span>}
                      {conv.lastMessage || "No messages"}
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[11.5px] text-muted-foreground">{conv.contactPhone}</span>
                      {conv.isNewLead && <Badge variant="blue">New lead</Badge>}
                      {waitingFor && (
                        <Badge variant="gold" dot suppressHydrationWarning>
                          Waiting {waitingFor}
                        </Badge>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
