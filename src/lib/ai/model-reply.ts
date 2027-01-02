import type OpenAI from "openai";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";

// ============================================================
// One reply from the model, with a time limit and one retry
// ============================================================
// The provider sometimes accepts a question and then never sends anything back
// (2 of 30 small test requests on 2 Jan 2027). Without a limit of our own the
// chat would say "Thinking..." for minutes.

/** How long the model may stay silent, before its first word or between words. */
export const REPLY_SILENCE_MS = 12_000;
/** One question may take several replies (a lookup, then the answer). No new
 * attempt waits past this, counted from when the question arrived. */
export const QUESTION_LIMIT_MS = 50_000;

/** The model went silent, stopped halfway, or sent an empty reply. */
export class ModelReplyError extends Error {
  constructor(reason: string) {
    super(`The model gave no complete reply: ${reason}`);
    this.name = "ModelReplyError";
  }
}

export interface ToolCallRequest {
  id: string;
  name: string;
  arguments: string;
}

export interface ModelReply {
  text: string;
  /** Lookups the model asks for; empty when the text is the answer. */
  toolCalls: ToolCallRequest[];
}

interface ReadOptions {
  /** Starts the request. It must pass the signal on, so giving up also closes it. */
  start: (signal: AbortSignal) => PromiseLike<AsyncIterable<ChatCompletionChunk>>;
  onText: (text: string) => void;
  onUsage?: (usage: OpenAI.CompletionUsage) => void;
  /** When the question arrived (Date.now()). */
  askedAt: number;
}

async function readOnce({ start, onText, onUsage, askedAt }: ReadOptions): Promise<ModelReply> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Waits for the next thing from the model, but never longer than allowed. */
  const orSilence = async <T>(next: PromiseLike<T>): Promise<T> => {
    const left = askedAt + QUESTION_LIMIT_MS - Date.now();
    try {
      return await Promise.race([
        next,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ModelReplyError("it went silent")),
            Math.max(0, Math.min(REPLY_SILENCE_MS, left))
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  let text = "";
  let finish: string | null = null;
  const calls = new Map<number, ToolCallRequest>();

  try {
    const chunks = (await orSilence(start(abort.signal)))[Symbol.asyncIterator]();
    for (;;) {
      const { done, value: chunk } = await orSilence(chunks.next());
      if (done) break;

      // The usage report arrives in a last chunk of its own, after the finish.
      if (chunk.usage) onUsage?.(chunk.usage);

      const choice = chunk.choices[0];
      if (choice?.finish_reason) finish = choice.finish_reason;
      if (choice?.delta?.content) {
        text += choice.delta.content;
        onText(choice.delta.content);
      }
      for (const part of choice?.delta?.tool_calls ?? []) {
        const existing = calls.get(part.index);
        if (existing) {
          existing.arguments += part.function?.arguments ?? "";
        } else {
          calls.set(part.index, {
            id: part.id ?? "",
            name: part.function?.name ?? "",
            arguments: part.function?.arguments ?? "",
          });
        }
      }
    }
  } catch (error) {
    abort.abort();
    throw error;
  }

  if (!finish) throw new ModelReplyError("it stopped halfway");
  const toolCalls = finish === "tool_calls" ? [...calls.values()] : [];
  if (!text.trim() && toolCalls.length === 0) throw new ModelReplyError("it was empty");
  return { text, toolCalls };
}

/** Reads one reply. If the model goes silent or sends nothing, asks once more,
 * unless part of the answer is already on the screen: a second try would then
 * repeat it. Any other failure (wrong key, no credit) is passed straight on. */
export async function readModelReply(options: ReadOptions): Promise<ModelReply> {
  let shown = false;
  const attempt = () =>
    readOnce({
      ...options,
      onText: (text) => {
        shown = true;
        options.onText(text);
      },
    });

  try {
    return await attempt();
  } catch (error) {
    const timeLeft = Date.now() - options.askedAt < QUESTION_LIMIT_MS;
    if (!(error instanceof ModelReplyError) || shown || !timeLeft) throw error;
    console.warn("[AI Chat]", error.message, "- asking once more");
    return attempt();
  }
}
