import { pushAiChatEndpoint } from "@/lib/push-api/ai-chat/endpoint";

// POST /api/v1/push/ai-chat: see src/lib/push-api/ai-chat/endpoint.ts.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const { POST, OPTIONS } = pushAiChatEndpoint;
