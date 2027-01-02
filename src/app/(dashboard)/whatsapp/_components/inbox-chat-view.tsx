"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useSession } from "next-auth/react";
import { format } from "date-fns";
import {
  Send,
  Check,
  CheckCheck,
  XCircle,
  ArrowLeft,
  FileText,
  AlertTriangle,
  UserCircle,
  Info,
  UserPlus,
  Paperclip,
  UserX,
  ChevronDown,
} from "lucide-react";
import Link from "next/link";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Face } from "@/components/ui/list-card";
import {
  LOOK_BUTTON_ICON,
  LOOK_BUTTON_MAIN,
  LOOK_LABEL,
  LOOK_SWITCH,
  LOOK_SWITCH_ITEM,
  LOOK_SWITCH_ON,
  LOOK_TONES,
  LOOK_TOOL,
} from "@/lib/ui/workspace-look";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  getConversation,
  sendWhatsAppMessage,
  getWhatsAppTemplates,
} from "@/actions/whatsapp.actions";
import { createLead, updateLeadStatus, updateLead, getAssignableUsers } from "@/actions/lead.actions";
import { MarkLostDialog, type LostAnswer } from "@/components/crm/mark-lost-dialog";
import { MarkWonDialog } from "@/components/crm/mark-won-dialog";
import { effectiveDue, formatFollowUp } from "@/lib/crm/follow-up-time";
import { istWallClock } from "@/lib/india-time";
import type { ConversationSummary } from "@/actions/whatsapp.actions";
import type { LeadStatus } from "@prisma/client";

const LEAD_STATUSES = [
  { value: "NEW", label: "New Lead", color: "bg-blue-500" },
  { value: "NOT_CONNECTED", label: "Not Connected", color: "bg-orange-400" },
  { value: "CONTACT_NOT_CONNECTED", label: "Contact not Connected", color: "bg-rose-400" },
  { value: "CONTACTED", label: "Contacted", color: "bg-orange-500" },
  { value: "QUALIFIED", label: "Qualified", color: "bg-purple-500" },
  { value: "PROPOSAL_SENT", label: "Proposal Sent", color: "bg-blue-400" },
  { value: "NEGOTIATION", label: "Opportunity", color: "bg-indigo-500" },
  { value: "WON", label: "Customer", color: "bg-emerald-500" },
  { value: "LOST", label: "Churned", color: "bg-red-500" },
];

// ============================================================
// Inbox Chat View — Right panel of WhatsApp Inbox
// ============================================================

interface WhatsAppMsg {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  content: string;
  templateName: string | null;
  status: string;
  whatsappId: string | null;
  failureReason: string | null;
  sentAt: string;
  contactId: string;
}

interface TemplateDef {
  name: string;
  label: string;
  body?: string | null;
  params: string[];
}

const KNOWN_TEMPLATE_BODIES: Record<string, string> = {
  lead_welcome:
    "Hi {{1}}, we've received your enquiry at Veloria Grand. One of our event consultants will contact you shortly. Reply to this message if you need anything sooner.",
  veloria_enquiry_followup:
    "Hi {{1}}, thank you for reaching out to Veloria Grand. Our event team is preparing your enquiry details. Please reply to this chat if you have any questions.",
  winback_event_proximity:
    "Hi {{1}}, your celebration on {{2}} is just around the corner!\n\nIf you're still looking for a venue, Veloria Grand may have availability for your date. Reply to this message and we'll check it for you right away.\n\n— Team Veloria Grand",
};

function renderMessageContent(msg: WhatsAppMsg, templates: TemplateDef[]): string {
  if (!msg.templateName) return msg.content;
  const tpl = templates.find((t) => t.name === msg.templateName);
  const body = tpl?.body || KNOWN_TEMPLATE_BODIES[msg.templateName];
  if (body && (msg.content.includes(" — ") || msg.content.startsWith("[Template:"))) {
    let values: string[] = [];
    if (msg.content.startsWith("[Template:")) {
      try {
        const m = /^\[Template:\s*[^\]]+\]\s*(\{[\s\S]*\})$/.exec(msg.content);
        if (m) values = Object.values(JSON.parse(m[1])).map((v) => String(v ?? ""));
      } catch {
        /* ignore */
      }
    } else if (msg.content.includes(" — ")) {
      const parts = msg.content.split(" — ");
      if (parts[1]) values = parts[1].split(" · ").map((s) => s.trim());
    }
    if (values.length > 0) {
      return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, idx) => {
        const i = parseInt(idx, 10) - 1;
        return values[i] !== undefined ? values[i] : `{{${idx}}}`;
      });
    }
    return body;
  }
  return msg.content;
}

interface InboxChatViewProps {
  conversation: ConversationSummary;
  onBack?: () => void;
  /**
   * Drawn under the header in place of this view's own 24-hour-window strip.
   * For a parent that already knows the window from the server (the console).
   */
  sessionSlot?: React.ReactNode;
}

// Status indicator component
function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case "READ":
      return <CheckCheck className="size-3.5 text-blue-400" />;
    case "DELIVERED":
      return <CheckCheck className="size-3.5 text-muted-foreground" />;
    case "SENT":
      return <Check className="size-3.5 text-muted-foreground" />;
    case "FAILED":
      return <XCircle className="size-3.5 text-red-400" />;
    default:
      return <Check className="size-3.5 text-muted-foreground" />;
  }
}

export function InboxChatView({ conversation, onBack, sessionSlot }: InboxChatViewProps) {
  const { data: session } = useSession();
  const [messages, setMessages] = useState<WhatsAppMsg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [sending, setSending] = useState(false);
  const [mode, setMode] = useState<"message" | "template">("message");
  const [messageText, setMessageText] = useState("");
  const [selectedTemplate, setSelectedTemplate] = useState("");
  const [templateParams, setTemplateParams] = useState<Record<string, string>>({});
  const [templates, setTemplates] = useState<TemplateDef[]>([]);
  
  // Track local lead status if updated
  const [currentLeadStatus, setCurrentLeadStatus] = useState<string | undefined>(
    conversation.leadStatus
  );
  const [wonOpen, setWonOpen] = useState(false);
  const [lostOpen, setLostOpen] = useState(false);
  // A lead this view created for a contact that had none. Kept with its
  // contact id so later stage/assignee changes update THIS lead instead of
  // creating another one, and a stale id never applies to a different
  // conversation if the view is reused.
  const [createdLead, setCreatedLead] = useState<{ contactId: string; id: string } | null>(null);
  const leadId =
    conversation.leadId ??
    (createdLead?.contactId === conversation.contactId ? createdLead.id : undefined);
  // Assignee state
  const [assigneeId, setAssigneeId] = useState<string | null>(conversation.assignedToId ?? null);
  const [assigneeName, setAssigneeName] = useState<string | null>(conversation.assignedToName ?? null);
  const [users, setUsers] = useState<{ id: string; name: string | null; role: string }[]>([]);
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);
  
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  // Load conversation messages
  const loadMessages = useCallback(async () => {
    try {
      const result = await getConversation(conversation.contactId);
      if (result.success && result.data) {
        // Messages come sorted desc from server, reverse for display
        setMessages([...(result.data as WhatsAppMsg[])].reverse());
        setError(null);
        setLastSyncedAt(new Date());
      } else {
        // Surface persistent sync failures instead of silently showing
        // an empty conversation (E-1).
        setError(result.error || "Failed to refresh messages");
      }
    } catch {
      setError("Failed to refresh messages");
    } finally {
      setLoading(false);
    }
  }, [conversation.contactId]);

  // Load templates
  useEffect(() => {
    getWhatsAppTemplates().then((result) => {
      if (result.success && result.data) {
        setTemplates(result.data as TemplateDef[]);
      }
    });
    // Load assignable users
    getAssignableUsers().then((result) => {
      if (result.success) setUsers(result.data);
    });
  }, []);

  // Load messages when conversation changes
  useEffect(() => {
    setLoading(true);
    loadMessages();
  }, [loadMessages]);

  // Scroll to bottom when messages change
  useEffect(() => {
    scrollToBottom();
  }, [messages, scrollToBottom]);

  // Polling for new messages every 10s
  useEffect(() => {
    const interval = setInterval(loadMessages, 10000);
    return () => clearInterval(interval);
  }, [loadMessages]);

  // Get current template definition
  const currentTemplate = templates.find((t) => t.name === selectedTemplate);

  // Handle send message
  async function handleSend() {
    if (mode === "message" && !messageText.trim()) return;
    if (mode === "template" && !selectedTemplate) return;

    setSending(true);
    try {
      const result = await sendWhatsAppMessage({
        contactId: conversation.contactId,
        content: mode === "message" ? messageText.trim() : undefined,
        templateName: mode === "template" ? selectedTemplate : undefined,
        params: mode === "template" ? templateParams : undefined,
      });

      if (result.success) {
        toast.success("Message sent");
        setMessageText("");
        setSelectedTemplate("");
        setTemplateParams({});
        // Reload messages
        await loadMessages();
      } else {
        toast.error(result.error || "Failed to send message");
      }
    } catch {
      toast.error("Failed to send message");
    } finally {
      setSending(false);
    }
  }

  // Handle keyboard shortcut
  function handleKeyDown(e: React.KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleSend();
    }
  }

  // Handle assignee change
  async function handleAssign(userId: string | null, userName: string | null) {
    if (!leadId) {
      toast.error("No lead found — set a lead status first to create a lead");
      return;
    }
    setAssigning(true);
    const prev = { id: assigneeId, name: assigneeName };
    setAssigneeId(userId);
    setAssigneeName(userName);
    setAssigneeOpen(false);
    try {
      // "" (not undefined) clears the owner — updateLead stores it as null;
      // undefined means "leave as is".
      const result = await updateLead(leadId, { assignedToId: userId ?? "" }, "whatsapp_inbox");
      if (result.success) {
        toast.success(userId ? `Assigned to ${userName ?? "rep"}` : "Returned to unassigned");
      } else {
        setAssigneeId(prev.id);
        setAssigneeName(prev.name);
        toast.error(result.error || "Failed to update assignee");
      }
    } catch {
      setAssigneeId(prev.id);
      setAssigneeName(prev.name);
      toast.error("Failed to update assignee");
    } finally {
      setAssigning(false);
    }
  }

  // Handle status update
  async function handleStatusChange(newStatus: string, why?: LostAnswer): Promise<boolean> {
    if (newStatus === currentLeadStatus) return true;
    // "Customer" is Won, and Won needs the booking value: ask for it first.
    if (newStatus === "WON") {
      if (!leadId) {
        toast.error("Create the lead first, then mark it Customer from here or the lead page.");
        return false;
      }
      setWonOpen(true);
      return false;
    }
    // Lost needs a reason: ask before anything is changed or created.
    if (newStatus === "LOST" && !why) {
      setLostOpen(true);
      return false;
    }
    // Optimistic UI update
    const previousStatus = currentLeadStatus;
    setCurrentLeadStatus(newStatus);
    
    try {
      if (leadId) {
        const result = await updateLeadStatus(leadId, newStatus as LeadStatus, undefined, "whatsapp_inbox", why);
        if (result.success) {
          const due = newStatus === "LOST" ? null : result.data.followUpDate;
          // A date that has passed is overdue work, not the next follow-up.
          toast.success("Status updated", due && effectiveDue(new Date(due)) > new Date() ? { description: `Next follow-up: ${formatFollowUp(due)}` } : undefined);
          return true;
        }
        // Revert on failure
        setCurrentLeadStatus(previousStatus);
        toast.error(result.error || "Failed to update status");
      } else {
        // Create new lead if they change status from dropdown and no lead exists
        const createResult = await createLead({
          contactId: conversation.contactId,
          title: `WhatsApp Lead - ${conversation.contactName}`,
          source: "WHATSAPP",
        });
        
        if (createResult.success && createResult.data) {
          const newLeadId = createResult.data.id;
          setCreatedLead({ contactId: conversation.contactId, id: newLeadId });
          if (newStatus === "NEW") {
            toast.success("Lead created");
            return true;
          }
          // New leads start as New; move it to the chosen stage. The stage can
          // be refused (e.g. Qualified needs event date, guests and type), so
          // only claim success when it actually saved.
          const statusResult = await updateLeadStatus(newLeadId, newStatus as LeadStatus, undefined, "whatsapp_inbox", why);
          if (statusResult.success) {
            toast.success("Lead created and status updated");
            return true;
          } else {
            setCurrentLeadStatus("NEW");
            toast.warning(
              `Lead created as New. ${statusResult.error || "The stage could not be changed."}`,
            );
          }
        } else {
          setCurrentLeadStatus(previousStatus);
          toast.error(createResult.error || "Failed to create lead");
        }
      }
    } catch {
      setCurrentLeadStatus(previousStatus);
      toast.error("Failed to update status");
    }
    return false;
  }

  // Group messages by date
  const groupedMessages = messages.reduce((acc, msg) => {
    const dateStr = format(istWallClock(msg.sentAt), "dd MMM yyyy");
    if (!acc[dateStr]) acc[dateStr] = [];
    acc[dateStr].push(msg);
    return acc;
  }, {} as Record<string, WhatsAppMsg[]>);

  // Check 24-hour session window
  const latestInbound = messages.find((m) => m.direction === "INBOUND");
  let isSessionOpen = false;
  let sessionTimeLeft = "";
  if (latestInbound) {
    const diffMs = new Date().getTime() - new Date(latestInbound.sentAt).getTime();
    const msIn24h = 24 * 60 * 60 * 1000;
    if (diffMs < msIn24h) {
      isSessionOpen = true;
      const timeLeftMs = msIn24h - diffMs;
      const hoursLeft = Math.floor(timeLeftMs / (1000 * 60 * 60));
      const minutesLeft = Math.floor((timeLeftMs % (1000 * 60 * 60)) / (1000 * 60));
      sessionTimeLeft = `${hoursLeft}h ${minutesLeft}m`;
    }
  }

  return (
    <div className="flex h-full min-w-0 flex-col">
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-[color:var(--look-rule,var(--border))] px-3 py-3 sm:px-[22px]">
        {onBack && (
          <button type="button" onClick={onBack} aria-label="Back to conversations" className={cn(LOOK_BUTTON_ICON, "-ml-1.5 md:hidden")}>
            <ArrowLeft className="size-4" aria-hidden />
          </button>
        )}
        <Face name={conversation.contactName} seed={conversation.contactId} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-[650] leading-[1.4] tracking-[-0.012em] text-foreground">{conversation.contactName}</p>
          <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
            <span className="truncate">{conversation.contactPhone}</span>
            <Badge variant="teal">Open</Badge>
          </p>
        </div>
        <div className="hidden items-center gap-2 sm:flex">
          <Popover open={assigneeOpen} onOpenChange={setAssigneeOpen}>
            <PopoverTrigger asChild>
              <button type="button" disabled={assigning} className={cn(LOOK_TOOL, "max-w-[170px] disabled:opacity-50")}>
                <UserCircle className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{assigneeName ?? "Assignee"}</span>
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-0">
              <div className="border-b px-3 py-2 text-[12px] font-semibold text-muted-foreground">
                Transfer to
              </div>
              <div className="max-h-64 overflow-y-auto">
                {/* Assign to me */}
                <button
                  type="button"
                  onClick={() => {
                    const myId = session?.user?.id ?? null;
                    const myName = session?.user?.name ?? null;
                    handleAssign(myId, myName);
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2.5 text-sm transition-colors hover:bg-muted/60"
                >
                  <span className={cn("flex size-7 items-center justify-center rounded-full", LOOK_TONES.teal)}>
                    <UserPlus className="size-3.5" />
                  </span>
                  <span className="font-medium">Assign to me</span>
                </button>
                {/* Return to unassigned */}
                <button
                  type="button"
                  onClick={() => handleAssign(null, null)}
                  className="flex w-full items-center gap-2.5 px-3 py-2.5 text-sm text-red-600 transition-colors hover:bg-muted/60 dark:text-red-400"
                >
                  <span className={cn("flex size-7 items-center justify-center rounded-full", LOOK_TONES.red)}>
                    <UserX className="size-3.5" />
                  </span>
                  <span className="font-medium">Return to unassigned</span>
                </button>
                <div className="my-1 border-t" />
                {/* All users */}
                {users.map((u) => {
                  const isAssigned = u.id === assigneeId;
                  return (
                    <button
                      type="button"
                      key={u.id}
                      onClick={() => handleAssign(u.id, u.name ?? null)}
                      className="flex w-full items-center gap-2.5 px-3 py-2.5 text-sm transition-colors hover:bg-muted/60"
                    >
                      <Face name={u.name} seed={u.id} className="size-7 text-[11px]" />
                      <span className="flex-1 text-left">
                        <span className={cn("block font-medium", isAssigned && "text-primary")}>
                          {u.name ?? "Unknown"}
                        </span>
                        <span className="block text-[11px] capitalize text-muted-foreground">
                          {u.role.toLowerCase().replace(/_/g, " ")}
                        </span>
                      </span>
                      {isAssigned && <Check className="size-3.5 text-primary" />}
                    </button>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>

          <Link href={`/contacts/${conversation.contactId}`} className={LOOK_TOOL}>
            <Info className="size-4 text-muted-foreground" aria-hidden /> Show info
          </Link>
          <Select
            value={currentLeadStatus || ""}
            onValueChange={(v) => void handleStatusChange(v)}
          >
            <SelectTrigger aria-label="Lead stage" className="h-10 w-[150px] rounded-[9px] border-input bg-card text-[13px] font-[535] text-foreground shadow-none md:h-[38px]">
              <SelectValue placeholder={currentLeadStatus ? "Status" : "New lead"} />
            </SelectTrigger>
            <SelectContent>
              <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">
                Stage
              </div>
              {LEAD_STATUSES.map((status) => (
                <SelectItem key={status.value} value={status.value}>
                  <div className="flex items-center gap-2">
                    <div className={cn("w-2 h-2 rounded-full", status.color)} />
                    {status.label}
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* The 24-hour window. A parent that knows the window from the server
          (the console) hands its own strip in `sessionSlot`. */}
      {sessionSlot !== undefined ? (
        sessionSlot
      ) : (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-[color:var(--look-rule,var(--border))] px-3 py-2 sm:px-[22px]">
          {isSessionOpen ? (
            <>
              <Badge variant="teal" dot>24-hour window · {sessionTimeLeft} left</Badge>
              <span className="text-[12px] text-muted-foreground">You can reply in your own words.</span>
            </>
          ) : (
            <>
              <Badge variant="gold" dot>Window closed</Badge>
              <span className="text-[12px] text-muted-foreground">You can only send approved templates.</span>
            </>
          )}
        </div>
      )}

      {/* Sync error banner — surface persistent polling failures (E-1) */}
      {error && (
        <div role="alert" className={cn("flex items-center gap-2 border-b border-[color:var(--look-rule,var(--border))] px-3 py-2 text-[12.5px] sm:px-[22px]", LOOK_TONES.red)}>
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
          <span className="flex-1">Failed to refresh messages: {error}</span>
          <button type="button" onClick={() => loadMessages()} className="font-[630] underline underline-offset-4">
            Retry
          </button>
        </div>
      )}

      {/* Messages */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 px-3 py-4 pb-8 sm:px-[22px]">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-12">
              <div className="size-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              <p className="text-[12.5px] text-muted-foreground">Loading messages…</p>
            </div>
          ) : messages.length === 0 ? (
            <p className="mx-auto max-w-sm py-12 text-center text-[13px] text-muted-foreground">
              {error
                ? "Could not load messages."
                : "No messages yet. Send the first message below."}
            </p>
          ) : (
            Object.entries(groupedMessages).map(([date, msgs]) => (
              <div key={date} className="space-y-2.5">
                {/* Date Divider */}
                <p className="py-1 text-center text-[12px] font-medium text-muted-foreground">{date}</p>

                {/* Messages for this date */}
                {msgs.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      "flex",
                      msg.direction === "OUTBOUND" ? "justify-end" : "justify-start"
                    )}
                  >
                    <div
                      className={cn(
                        "relative max-w-[85%] break-words rounded-[13px] border px-[15px] py-2.5 text-foreground md:max-w-[70%]",
                        msg.direction === "OUTBOUND"
                          ? "rounded-br-[4px] border-[#efd7e0] bg-accent dark:border-transparent"
                          : "rounded-bl-[4px] border-border bg-card"
                      )}
                    >
                      {/* Template badge */}
                      {msg.templateName && (
                        <div className="mb-1.5 flex items-center gap-1 border-b border-[color:var(--look-rule,var(--border))] pb-1.5 text-muted-foreground">
                          <FileText className="size-3" aria-hidden />
                          <span className="text-[11px] font-medium">
                            Template: {msg.templateName}
                          </span>
                        </div>
                      )}

                      {/* Message content */}
                      <p className="whitespace-pre-wrap pb-1 pr-12 text-[14px] leading-relaxed">
                        {renderMessageContent(msg, templates)}
                      </p>

                      {/* Failure reason */}
                      {msg.direction === "OUTBOUND" &&
                        msg.status === "FAILED" &&
                        msg.failureReason && (
                          <div className={cn("mb-4 mt-1.5 flex items-start gap-1 rounded-[7px] px-2 py-1 text-[11.5px] leading-snug", LOOK_TONES.red)}>
                            <XCircle className="mt-0.5 size-3 shrink-0" aria-hidden />
                            <span>{msg.failureReason}</span>
                          </div>
                        )}

                      {/* Timestamp + status */}
                      <div className="absolute bottom-1.5 right-2.5 flex items-center justify-end gap-1 text-[10.5px] text-muted-foreground">
                        <span>{format(istWallClock(msg.sentAt), "HH:mm")}</span>
                        {msg.direction === "OUTBOUND" && (
                          <StatusIcon status={msg.status} />
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ))
          )}
          <div ref={messagesEndRef} />
        </div>
      </ScrollArea>

      {/* Input Area */}
      <div className="border-t border-[color:var(--look-rule,var(--border))] px-3 py-3 sm:px-[22px]">
        {/* Mode toggle */}
        <div className="mb-2.5 flex items-center justify-between gap-3">
        <div role="group" aria-label="What to send" className={LOOK_SWITCH}>
          {(
            [
              { key: "message", label: "Message" },
              { key: "template", label: "Template" },
            ] as const
          ).map((m) => (
            <button key={m.key} type="button" aria-pressed={mode === m.key} onClick={() => setMode(m.key)} className={cn(LOOK_SWITCH_ITEM, mode === m.key && LOOK_SWITCH_ON)}>
              {m.label}
            </button>
          ))}
        </div>
          {mode === "message" && <span className="hidden text-[12px] text-muted-foreground sm:block">Ctrl+Enter to send</span>}
        </div>

        {mode === "message" ? (
          <div className="flex items-end gap-2">
            <button type="button" aria-label="Attach a file" className={LOOK_BUTTON_ICON}>
              <Paperclip className="size-[18px]" aria-hidden />
            </button>
            <Textarea
              placeholder="Type a message"
              aria-label="Message"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              onKeyDown={handleKeyDown}
              className="max-h-[120px] min-h-10 resize-none bg-card py-2.5"
              rows={1}
            />
            <button type="button" onClick={handleSend} disabled={!messageText.trim() || sending} className={LOOK_BUTTON_MAIN}>
              <Send className="size-4" aria-hidden />
              {sending ? "Sending…" : "Send"}
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <Select
              value={selectedTemplate}
              onValueChange={(v) => {
                setSelectedTemplate(v);
                setTemplateParams({});
              }}
            >
              <SelectTrigger aria-label="Template" className="h-10 w-full rounded-[9px] border-input bg-card shadow-none">
                <SelectValue placeholder="Choose a template" />
              </SelectTrigger>
              <SelectContent>
                {templates.map((t) => (
                  <SelectItem key={t.name} value={t.name}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Template params */}
            {currentTemplate && currentTemplate.params.length > 0 && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {currentTemplate.params.map((param) => (
                  <div key={param} className="space-y-1">
                    <Label className={cn(LOOK_LABEL, "capitalize")}>
                      {param.replace(/([A-Z])/g, " $1").trim()}
                    </Label>
                    <Input
                      placeholder={`Enter ${param}`}
                      value={templateParams[param] ?? ""}
                      onChange={(e) =>
                        setTemplateParams((prev) => ({
                          ...prev,
                          [param]: e.target.value,
                        }))
                      }
                      className="h-10 bg-card"
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end">
              <button type="button" onClick={handleSend} disabled={!selectedTemplate || sending} className={LOOK_BUTTON_MAIN}>
                <Send className="size-4" aria-hidden />
                {sending ? "Sending…" : "Send template"}
              </button>
            </div>
          </div>
        )}
      </div>
      {leadId && (
        <MarkWonDialog
          leadId={leadId}
          open={wonOpen}
          onOpenChange={setWonOpen}
          onWon={() => setCurrentLeadStatus("WON")}
          submit={(booking) => updateLeadStatus(leadId, "WON", booking, "whatsapp_inbox")}
        />
      )}
      <MarkLostDialog
        open={lostOpen}
        onOpenChange={setLostOpen}
        who={conversation.contactName}
        onSave={(why) => handleStatusChange("LOST", why)}
      />
    </div>
  );
}
