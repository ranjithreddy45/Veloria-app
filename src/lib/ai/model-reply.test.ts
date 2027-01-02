import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { ModelReplyError, QUESTION_LIMIT_MS, readModelReply, REPLY_SILENCE_MS } from "./model-reply";

type Delta = { content?: string; tool_calls?: unknown[] };
const chunk = (delta: Delta, finish: string | null = null) =>
  ({ choices: [{ delta, finish_reason: finish }] }) as unknown as ChatCompletionChunk;
const silence = () => new Promise<never>(() => {});

async function* reply(...chunks: ChatCompletionChunk[]) {
  yield* chunks;
}
async function* thenSilent(...chunks: ChatCompletionChunk[]) {
  yield* chunks;
  await silence();
}

/** Each attempt takes the next answer in the list. */
function ask(...attempts: Array<() => Promise<AsyncIterable<ChatCompletionChunk>>>) {
  const signals: AbortSignal[] = [];
  const shown: string[] = [];
  const result = readModelReply({
    askedAt: Date.now(),
    start: (signal) => attempts[signals.push(signal) - 1](),
    onText: (text) => shown.push(text),
  });
  result.catch(() => {});
  return { result, signals, shown };
}

const good = async () => reply(chunk({ content: "14 new " }), chunk({ content: "leads" }), chunk({}, "stop"));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("readModelReply", () => {
  it("passes on a normal answer, asked once", async () => {
    const { result, signals, shown } = ask(good);
    await expect(result).resolves.toEqual({ text: "14 new leads", toolCalls: [] });
    expect(shown).toEqual(["14 new ", "leads"]);
    expect(signals).toHaveLength(1);
  });

  it("joins a lookup that arrives in pieces", async () => {
    const { result } = ask(async () =>
      reply(
        chunk({ tool_calls: [{ index: 0, id: "a", function: { name: "getLeadsData", arguments: '{"date' } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: 'Range":"this_month"}' } }] }),
        chunk({}, "tool_calls")
      )
    );
    await expect(result).resolves.toEqual({
      text: "",
      toolCalls: [{ id: "a", name: "getLeadsData", arguments: '{"dateRange":"this_month"}' }],
    });
  });

  it("closes a silent request after the limit and asks once more", async () => {
    const { result, signals } = ask(silence, good);
    await vi.advanceTimersByTimeAsync(REPLY_SILENCE_MS - 1);
    expect(signals).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toMatchObject({ text: "14 new leads" });
    expect(signals[0].aborted).toBe(true);
    expect(signals).toHaveLength(2);
  });

  it("gives up after the second silence", async () => {
    const { result, signals } = ask(silence, silence);
    await vi.advanceTimersByTimeAsync(REPLY_SILENCE_MS * 2);
    await expect(result).rejects.toBeInstanceOf(ModelReplyError);
    expect(signals).toHaveLength(2);
  });

  it("asks once more when the reply is empty or cut off before any text", async () => {
    for (const bad of [async () => reply(chunk({}, "stop")), async () => reply()]) {
      const { result, signals } = ask(bad, good);
      await expect(result).resolves.toMatchObject({ text: "14 new leads" });
      expect(signals).toHaveLength(2);
    }
  });

  it("does not repeat an answer that is already partly on the screen", async () => {
    const { result, signals, shown } = ask(async () => thenSilent(chunk({ content: "14 new" })), good);
    await vi.advanceTimersByTimeAsync(REPLY_SILENCE_MS);
    await expect(result).rejects.toBeInstanceOf(ModelReplyError);
    expect(signals).toHaveLength(1);
    expect(shown).toEqual(["14 new"]);
  });

  it("lets a long answer run as long as words keep coming", async () => {
    async function* slow() {
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, REPLY_SILENCE_MS - 1000));
        yield chunk({ content: "." });
      }
      yield chunk({}, "stop");
    }
    const { result } = ask(async () => slow());
    await vi.advanceTimersByTimeAsync(REPLY_SILENCE_MS * 4);
    await expect(result).resolves.toMatchObject({ text: "...." });
  });

  it("starts no second attempt once the whole question has run out of time", async () => {
    const start = vi.fn(silence);
    const result = readModelReply({ askedAt: Date.now() - QUESTION_LIMIT_MS, start, onText: () => {} });
    result.catch(() => {});
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).rejects.toBeInstanceOf(ModelReplyError);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("passes any other failure straight on, such as a wrong key", async () => {
    const wrongKey = Object.assign(new Error("Incorrect API key"), { status: 401 });
    const { result, signals } = ask(() => Promise.reject(wrongKey), good);
    await expect(result).rejects.toBe(wrongKey);
    expect(signals).toHaveLength(1);
  });
});
