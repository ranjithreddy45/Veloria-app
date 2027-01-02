import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { isVenueScopedRole } from "@/lib/roles";
import { getAssistantAI, modelParams, type AssistantAI } from "@/lib/ai/openai-client";
import { ModelReplyError, readModelReply } from "@/lib/ai/model-reply";
import { buildCRMSystemPrompt } from "@/lib/ai/system-prompt";
import { assistantActionsOn, assistantToolNames, assistantTools, executeCRMTool, type ToolContext } from "@/lib/ai/crm-tools";
import { chatRequestSchema } from "@/schemas/ai.schema";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { clientIpOfHeaders } from "@/lib/hr/geo";
import type OpenAI from "openai";

export const runtime = "nodejs";
export const maxDuration = 60;

/** What staff see when an answer fails partway. */
const CHAT_ERROR =
  "I could not finish that answer. Please ask again in a minute. If it keeps happening, tell your admin.";

export async function POST(req: NextRequest) {
  // Auth check
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Rate limit: 30 AI requests per minute per user
  const identifier = session?.user?.id || clientIpOfHeaders(req.headers) || "anonymous";
  const rateCheck = checkRateLimit(`ai-chat:${identifier}`, { maxRequests: 30, windowSeconds: 60 });
  if (!rateCheck.success) {
    return rateLimitResponse(rateCheck.resetIn);
  }

  // Permission check. CRM venue scope: the assistant's tools read leads,
  // bookings and revenue company-wide with no venue filter, so a venue-scoped
  // CRM is refused even if ai:use is ever granted to it.
  if (!hasPermission(session.user.role ?? "", "ai:use") || isVenueScopedRole(session.user.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Parse request
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", details: parsed.error.flatten() }, { status: 400 });
  }

  const { messages, context } = parsed.data;

  // Build the tool-execution context: who is acting, and from where.
  const toolCtx: ToolContext = {
    userId: session.user.id as string,
    userName: session.user.name ?? "Team Member",
    role: session.user.role ?? "",
    claims: session.user,
    path: context?.path,
    entityType: context?.entityType,
    entityId: context?.entityId,
    entityLabel: context?.entityLabel,
  };

  // Streaming + tool-calling needs a real OpenAI-SDK client: the assistant's own
  // (VELORIA_AI_API_KEY), else the app-wide OpenAI/Groq one. Gemini uses
  // direct-fetch (no streaming/tools), so Gemini/none fall to Smart (keyword) mode.
  const ai = getAssistantAI();

  // Create SSE stream
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      try {
        const lastMessage = messages[messages.length - 1]?.content ?? "";
        if (ai) {
          // Full AI mode
          const systemPrompt = buildCRMSystemPrompt({
            name: session.user.name,
            role: session.user.role ?? "Unknown",
            today: new Date().toLocaleDateString("en-IN", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
              timeZone: "Asia/Kolkata",
            }),
            context,
            actions: assistantActionsOn(),
            tools: assistantToolNames(toolCtx),
          });

          const openaiMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
            { role: "system", content: systemPrompt },
            ...messages.map((m) => ({
              role: m.role as "user" | "assistant",
              content: m.content,
            })),
          ];

          const progress: ChatProgress = { askedAt: Date.now(), sent: false, calls: 0, inputTokens: 0, outputTokens: 0 };
          try {
            await streamWithToolCalls(ai, openaiMessages, controller, encoder, toolCtx, progress);
          } catch (error) {
            // The model could not be used (wrong key, no credit left, a setting it
            // refuses). If nothing has reached the screen and no tool has run,
            // answer the way the assistant does without a model, not with an error.
            // A model that stayed silent twice is different: keyword answers could
            // miss the point of the question, so say plainly that it did not work.
            if (progress.sent || error instanceof ModelReplyError) throw error;
            console.error(
              "[AI Chat] model call failed; answering in Smart mode:",
              error instanceof Error ? error.message : error
            );
            await handleFallbackQuery(lastMessage, controller, encoder, toolCtx);
          } finally {
            // One line per question, so the real cost can be read off the server log.
            if (progress.calls > 0) {
              console.log(
                "[AI Chat usage]",
                JSON.stringify({
                  user: session.user.id,
                  model: ai.model,
                  calls: progress.calls,
                  inputTokens: progress.inputTokens,
                  outputTokens: progress.outputTokens,
                })
              );
            }
          }
        } else {
          // Fallback mode: use CRM tools directly with pattern matching
          await handleFallbackQuery(lastMessage, controller, encoder, toolCtx);
        }
      } catch (error) {
        console.error("[AI Chat Error]", error);
        // The log above keeps the details; staff get a plain sentence, never the
        // provider's own error text.
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: CHAT_ERROR })}\n\n`));
      } finally {
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

// ============================================================
// Fallback Mode: Pattern-matching CRM queries without OpenAI
// ============================================================

async function handleFallbackQuery(
  query: string,
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  ctx: ToolContext
) {
  const q = query.toLowerCase();
  const { userName } = ctx;
  const can = assistantToolNames(ctx);

  function send(text: string) {
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: text })}\n\n`));
  }

  function sendToolCall(name: string) {
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ tool_call: name })}\n\n`));
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function sendChart(chart: Record<string, any>) {
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ chart })}\n\n`));
  }

  /** One lookup as this person. Null = not theirs to see, or it failed: already said. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function look(name: string, args: Record<string, unknown>): Promise<any> {
    if (!can.has(name)) {
      send("You do not have access to this in Veloria. Please ask your admin if you need it.\n");
      return null;
    }
    sendToolCall(name);
    const data = JSON.parse(await executeCRMTool(name, args, ctx));
    if (!data.error) return data;
    send("I could not read that just now. Please ask again in a minute.\n");
    return null;
  }

  // Detect intent and call appropriate CRM tool
  const asksWins = /\b(won(?!['’]t)|win|wins|closed)\b/.test(q) && !/search|revenue|pipeline|task/.test(q);
  if (asksWins || (q.includes("lead") && (q.includes("how many") || q.includes("count") || q.includes("this month") || q.includes("new")))) {
    const lastMonth = q.includes("last month");
    const dateRange = lastMonth ? "last_month" : "this_month";
    const month = lastMonth ? "last month" : "this month";
    const parsed = await look("getLeadsData", { dateRange });
    if (!parsed) return;
    const won = JSON.parse(await executeCRMTool("getLeadsData", { status: "WON", dateRange }, ctx)).count;
    const count = parsed.count ?? 0;
    const wonLine = `**Won ${month} (by closing day):** ${won ?? "could not be read"}\n\n`;
    if (asksWins) send(wonLine);
    send(`📊 **New leads ${month}, by where they stand now**\n\n${userName}, **${count} new leads** came in ${month}.\n\n`);
    if (parsed.byStatus) {
      const STATUS_COLORS: Record<string, string> = {
        NEW: "#3b82f6", CONTACTED: "#8b5cf6", QUALIFIED: "#06b6d4",
        PROPOSAL_SENT: "#f59e0b", WON: "#22c55e", LOST: "#ef4444",
        JUNK: "#6b7280", UNKNOWN: "#9ca3af",
      };
      const statusCounts: Record<string, number> = parsed.byStatus;
      const chartData = Object.entries(statusCounts).map(([name, value]) => ({
        name, value, fill: STATUS_COLORS[name] ?? "#8884d8",
      }));
      sendChart({ type: "pie", data: chartData, title: "New leads by status now" });
      send("**By status now:**\n");
      for (const [status, cnt] of Object.entries(statusCounts)) {
        send(`- ${status}: ${cnt}\n`);
      }
    }
    if (!asksWins) send(`\n${wonLine}`);
  } else if (q.includes("pipeline") || (q.includes("deal") && q.includes("summary"))) {
    const parsed = await look("getPipelineSummary", {});
    if (!parsed) return;
    send(`📈 **Pipeline Summary**\n\n`);
    if (parsed.stages && Array.isArray(parsed.stages)) {
      const STAGE_COLORS = ["#3b82f6", "#8b5cf6", "#f59e0b", "#06b6d4", "#22c55e", "#ef4444", "#ec4899", "#6366f1"];
      const fmt = (v: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(v);
      const chartData = parsed.stages.map((s: { stageName?: string; name?: string; totalValue?: number; dealCount?: number }, i: number) => ({
        name: s.stageName ?? s.name ?? "—",
        value: s.totalValue ?? 0,
        deals: s.dealCount ?? 0,
        fill: STAGE_COLORS[i % STAGE_COLORS.length],
      }));
      sendChart({ type: "bar", data: chartData, title: "Pipeline by Stage", valueKey: "value", labelKey: "name" });
      let totalDeals = 0;
      let totalValue = 0;
      for (const stage of parsed.stages) {
        totalDeals += stage.dealCount ?? 0;
        totalValue += stage.totalValue ?? 0;
      }
      send(`**Total Pipeline Value:** ${fmt(totalValue)}\n`);
      send(`**Total Deals:** ${totalDeals}\n`);
    } else {
      send("The pipeline could not be read.\n");
    }
  } else if (q.includes("revenue") || q.includes("earning") || q.includes("income") || q.includes("sales")) {
    const parsed = await look("getRevenueStats", { period: "this_month" });
    if (!parsed) return;
    const fmt = (v: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(v);
    send(`💰 **Revenue Stats**\n\n`);
    const chartData = [
      { name: "This Month", value: parsed.thisMonth ?? 0, fill: "#3b82f6" },
      { name: "Last Month", value: parsed.lastMonth ?? 0, fill: "#8b5cf6" },
      { name: "This Quarter", value: parsed.thisQuarter ?? 0, fill: "#06b6d4" },
      { name: "All Time", value: parsed.total ?? 0, fill: "#22c55e" },
    ];
    sendChart({ type: "bar", data: chartData, title: "Revenue Breakdown", valueKey: "value", labelKey: "name" });
    send(`- **This Month:** ${fmt(parsed.thisMonth ?? 0)}\n`);
    send(`- **Last Month:** ${fmt(parsed.lastMonth ?? 0)}\n`);
    send(`- **This Quarter:** ${fmt(parsed.thisQuarter ?? 0)}\n`);
    send(`- **All Time Total:** ${fmt(parsed.total ?? 0)}\n`);
  } else if (q.includes("event") || q.includes("upcoming") || q.includes("booking")) {
    const parsed = await look("getUpcomingEvents", { days: 30 });
    if (!parsed) return;
    send(`📅 **Upcoming Events (Next 30 Days)**\n\n`);
    const events = parsed.upcomingEvents ?? parsed.events ?? [];
    if (Array.isArray(events) && events.length > 0) {
      // Group events by status for a pie chart
      const statusColors: Record<string, string> = {
        CONFIRMED: "#22c55e", PENDING: "#f59e0b", TENTATIVE: "#3b82f6",
        IN_PROGRESS: "#8b5cf6", COMPLETED: "#6b7280", CANCELLED: "#ef4444",
      };
      const statusCounts: Record<string, number> = {};
      for (const event of events) {
        const s = event.status ?? "UNKNOWN";
        statusCounts[s] = (statusCounts[s] || 0) + 1;
      }
      if (Object.keys(statusCounts).length > 1) {
        const chartData = Object.entries(statusCounts).map(([name, value]) => ({
          name, value, fill: statusColors[name] ?? "#8884d8",
        }));
        sendChart({ type: "pie", data: chartData, title: "Events by Status" });
      }
      for (const event of events) {
        const dateStr = event.eventDate ?? event.date;
        const date = dateStr ? new Date(dateStr).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "TBD";
        send(`- **${event.eventName ?? event.name}** — ${date} | ${event.venueName ?? ""} (${event.status})\n`);
      }
      send(`\n**Total:** ${parsed.count ?? events.length} events\n`);
    } else {
      send("No upcoming events in the next 30 days.\n");
    }
  } else if (q.includes("overdue") || (q.includes("task") && (q.includes("pending") || q.includes("due")))) {
    const parsed = await look("getOverdueTasks", {});
    if (!parsed) return;
    send(`⚠️ **Overdue Tasks**\n\n`);
    const tasks = parsed.overdueTasks ?? parsed.tasks ?? [];
    if (Array.isArray(tasks) && tasks.length > 0) {
      // Group by priority for a pie chart
      const priorityColors: Record<string, string> = {
        URGENT: "#ef4444", HIGH: "#f59e0b", MEDIUM: "#3b82f6", LOW: "#22c55e",
      };
      const priorityCounts: Record<string, number> = {};
      for (const task of tasks) {
        const p = task.priority ?? "MEDIUM";
        priorityCounts[p] = (priorityCounts[p] || 0) + 1;
      }
      if (Object.keys(priorityCounts).length > 1) {
        const chartData = Object.entries(priorityCounts).map(([name, value]) => ({
          name, value, fill: priorityColors[name] ?? "#8884d8",
        }));
        sendChart({ type: "pie", data: chartData, title: "Tasks by Priority" });
      }
      for (const task of tasks.slice(0, 10)) {
        const dueDate = task.dueDate ? new Date(task.dueDate).toLocaleDateString("en-IN") : "No date";
        send(`- **${task.title}** — Due: ${dueDate} (${task.priority ?? "MEDIUM"})\n`);
      }
      send(`\n**Total Overdue:** ${parsed.count ?? tasks.length}\n`);
    } else {
      send("✅ No overdue tasks. Great work!\n");
    }
  } else if (q.includes("contact") && q.includes("search")) {
    const searchTerm = query.replace(/search|contact|find|for/gi, "").trim();
    const parsed = await look("searchContacts", { query: searchTerm || query });
    if (!parsed) return;
    send(`🔍 **Contact Search Results**\n\n`);
    if (parsed.contacts && Array.isArray(parsed.contacts) && parsed.contacts.length > 0) {
      for (const c of parsed.contacts.slice(0, 10)) {
        send(`- **${c.name}** — ${c.email ?? "No email"} | ${c.phone ?? "No phone"}${c.company ? ` | ${c.company}` : ""}\n`);
      }
    } else {
      send("No contacts found matching your query.\n");
    }
  } else {
    // Default: show available commands
    send(`👋 Hi ${userName}! I'm **Veloria AI**, your CRM assistant.\n\n`);
    send(`I'm running in **Smart Mode** (without OpenAI). Here's what I can help with:\n\n`);
    const ideas: [string, string][] = [
      ["getLeadsData", `- 📊 **"How many leads this month?"** — Lead stats\n`],
      ["getLeadsData", `- 🏆 **"How many did we win this month?"**: Deals closed\n`],
      ["getPipelineSummary", `- 📈 **"Show me the pipeline summary"** — Deal pipeline overview\n`],
      ["getRevenueStats", `- 💰 **"Revenue stats"** — Revenue & invoicing data\n`],
      ["getUpcomingEvents", `- 📅 **"Upcoming events"** — Bookings in next 30 days\n`],
      ["getOverdueTasks", `- ⚠️ **"Overdue tasks"** — Tasks needing attention\n`],
      ["searchContacts", `- 🔍 **"Search contact John"** — Find contacts\n`],
    ];
    send(ideas.filter(([tool]) => can.has(tool)).map(([, line]) => line).join("") + "\n");
    send(`*Tip: Add an OPENAI_API_KEY or GROQ_API_KEY (free) in Settings → Integrations to unlock full conversational AI mode. (A Gemini key powers the other AI features but not this chat's tool-calling.)*\n`);
  }
}

// ============================================================
// Streaming with tool call handling loop (OpenAI mode)
// ============================================================

/** What one question has done so far. */
interface ChatProgress {
  /** When the question arrived. */
  askedAt: number;
  /** Set once anything has been shown or any tool has started. */
  sent: boolean;
  /** Requests made to the model, and the text that went in and came out. */
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

async function streamWithToolCalls(
  ai: AssistantAI,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  toolCtx: ToolContext,
  progress: ChatProgress,
  depth = 0
): Promise<void> {
  // Safety: prevent infinite tool call loops
  if (depth > 5) {
    controller.enqueue(
      encoder.encode(`data: ${JSON.stringify({ content: "\n\n[Maximum tool call depth reached]" })}\n\n`)
    );
    return;
  }

  const { text, toolCalls } = await readModelReply({
    askedAt: progress.askedAt,
    start: (signal) => {
      progress.calls += 1;
      return ai.client.chat.completions.create(
        {
          model: ai.model,
          messages,
          tools: assistantTools(toolCtx),
          stream: true,
          // Ask OpenAI to report how much text went in and out.
          ...(ai.provider === "openai" ? { stream_options: { include_usage: true } } : {}),
          ...modelParams(ai.provider, ai.model),
        },
        { signal }
      );
    },
    onText: (content) => {
      progress.sent = true;
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content })}\n\n`));
    },
    onUsage: (usage) => {
      progress.inputTokens += usage.prompt_tokens ?? 0;
      progress.outputTokens += usage.completion_tokens ?? 0;
    },
  });

  if (toolCalls.length === 0) return;

  // Build the assistant message with tool calls
  const assistantMsg: OpenAI.Chat.Completions.ChatCompletionMessageParam = {
    role: "assistant",
    content: text || null,
    tool_calls: toolCalls.map((tc) => ({
      id: tc.id,
      type: "function" as const,
      function: {
        name: tc.name,
        arguments: tc.arguments,
      },
    })),
  };

  const updatedMessages = [...messages, assistantMsg];

  // Execute each tool call
  for (const tc of toolCalls) {
    // Signal the client that we're executing a tool
    progress.sent = true;
    controller.enqueue(
      encoder.encode(`data: ${JSON.stringify({ tool_call: tc.name })}\n\n`)
    );

    let toolArgs: Record<string, unknown> = {};
    try {
      toolArgs = JSON.parse(tc.arguments || "{}");
    } catch {
      toolArgs = {};
    }

    const result = await executeCRMTool(tc.name, toolArgs, toolCtx);

    // Add tool result to messages
    updatedMessages.push({
      role: "tool",
      tool_call_id: tc.id,
      content: result,
    });
  }

  // Recurse to continue the conversation with tool results
  await streamWithToolCalls(ai, updatedMessages, controller, encoder, toolCtx, progress, depth + 1);
}
