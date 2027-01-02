import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real SDK is replaced by a stand-in that records what it is asked.
const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("openai", () => ({
  default: class {
    apiKey: string;
    baseURL?: string;
    chat = { completions: { create } };
    constructor(options: { apiKey: string; baseURL?: string }) {
      this.apiKey = options.apiKey;
      this.baseURL = options.baseURL;
    }
  },
}));

const KEYS = [
  "VELORIA_AI_API_KEY",
  "VELORIA_AI_MODEL",
  "OPENAI_API_KEY",
  "OPENAI_MODEL",
  "GROQ_API_KEY",
  "GROQ_MODEL",
  "GOOGLE_AI_API_KEY",
  "GEMINI_MODEL",
];

/** The module remembers which keys it saw, so each test loads a fresh copy. */
async function load() {
  vi.resetModules();
  return import("./openai-client");
}

const answer = (text: string) => ({ choices: [{ message: { content: text } }] });

beforeEach(() => {
  create.mockReset();
  for (const key of KEYS) vi.stubEnv(key, "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("modelParams", () => {
  it("switches thinking off and renames the length limit for GPT-6 models", async () => {
    const { modelParams } = await load();
    expect(modelParams("openai", "gpt-6-luna", { temperature: 0.7, maxTokens: 2048 })).toEqual({
      reasoning_effort: "none",
      temperature: 0.7,
      max_completion_tokens: 2048,
    });
    // The assistant's streamed call passes no options: only the thinking switch.
    expect(modelParams("openai", "gpt-6-luna")).toEqual({ reasoning_effort: "none" });
  });

  it("leaves every other model exactly as it was", async () => {
    const { modelParams } = await load();
    expect(modelParams("openai", "gpt-4o-mini", { temperature: 0.7, maxTokens: 1024 })).toEqual({
      temperature: 0.7,
      max_tokens: 1024,
    });
    expect(modelParams("openai", "gpt-4o-mini")).toEqual({});
    expect(modelParams("groq", "llama-3.3-70b-versatile", { maxTokens: 512 })).toEqual({
      max_tokens: 512,
    });
    // A GPT-6 name only counts on OpenAI itself.
    expect(modelParams("groq", "gpt-6-luna", { maxTokens: 512 })).toEqual({ max_tokens: 512 });
  });
});

describe("getAssistantAI", () => {
  it("has no model when no key is set", async () => {
    const { getAssistantAI } = await load();
    expect(getAssistantAI()).toBeNull();
  });

  it("uses its own key with GPT-6 Luna, and leaves the other AI features off", async () => {
    vi.stubEnv("VELORIA_AI_API_KEY", "test-assistant-key");
    const { getAssistantAI, getAIProvider, getOpenAIClient } = await load();

    const ai = getAssistantAI();
    expect(ai?.model).toBe("gpt-6-luna");
    expect(ai?.provider).toBe("openai");
    expect((ai?.client as unknown as { apiKey: string }).apiKey).toBe("test-assistant-key");

    // Lead scores, sentiment, AI-written first replies and the rest read these.
    expect(getAIProvider()).toBe("none");
    expect(getOpenAIClient()).toBeNull();
  });

  it("takes another model name when one is set", async () => {
    vi.stubEnv("VELORIA_AI_API_KEY", "test-assistant-key");
    vi.stubEnv("VELORIA_AI_MODEL", "gpt-6-sol");
    const { getAssistantAI } = await load();
    expect(getAssistantAI()?.model).toBe("gpt-6-sol");
  });

  it("shares the app-wide key when it has none of its own, as before", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-shared-key");
    const { getAssistantAI } = await load();
    const ai = getAssistantAI();
    expect(ai?.model).toBe("gpt-4o-mini");
    expect((ai?.client as unknown as { apiKey: string }).apiKey).toBe("test-shared-key");
  });

  it("does not use Gemini, which cannot stream or call tools here", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-gemini-key");
    const { getAssistantAI } = await load();
    expect(getAssistantAI()).toBeNull();
  });
});

describe("chatCompletionWithSystem", () => {
  it("asks the assistant's model when called from inside the assistant", async () => {
    vi.stubEnv("VELORIA_AI_API_KEY", "test-assistant-key");
    create.mockResolvedValueOnce(answer("Dear guest"));
    const { chatCompletionWithSystem } = await load();

    const text = await chatCompletionWithSystem({
      system: "Write an email.",
      user: "Contact: Test Person",
      temperature: 0.7,
      use: "assistant",
    });

    expect(text).toBe("Dear guest");
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toMatchObject({
      model: "gpt-6-luna",
      reasoning_effort: "none",
      temperature: 0.7,
      max_completion_tokens: 2048,
    });
    expect(create.mock.calls[0][0]).not.toHaveProperty("max_tokens");
  });

  it("stays off for every other caller when only the assistant has a key", async () => {
    vi.stubEnv("VELORIA_AI_API_KEY", "test-assistant-key");
    const { chatCompletionWithSystem } = await load();

    const text = await chatCompletionWithSystem({ system: "s", user: "u" });

    expect(text).toBe("AI not configured");
    expect(create).not.toHaveBeenCalled();
  });

  it("asks again without a temperature when the model refuses one", async () => {
    vi.stubEnv("VELORIA_AI_API_KEY", "test-assistant-key");
    create
      .mockRejectedValueOnce(
        Object.assign(new Error("Unsupported value: 'temperature' is not supported."), {
          status: 400,
          param: "temperature",
        })
      )
      .mockResolvedValueOnce(answer("ok"));
    const { chatCompletionWithSystem } = await load();

    const text = await chatCompletionWithSystem({ system: "s", user: "u", use: "assistant" });

    expect(text).toBe("ok");
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0][0]).toHaveProperty("temperature");
    expect(create.mock.calls[1][0]).not.toHaveProperty("temperature");
    expect(create.mock.calls[1][0]).toMatchObject({ model: "gpt-6-luna", reasoning_effort: "none" });
  });

  it("does not hide any other failure, such as a wrong key", async () => {
    vi.stubEnv("VELORIA_AI_API_KEY", "test-assistant-key");
    create.mockRejectedValueOnce(Object.assign(new Error("Incorrect API key"), { status: 401 }));
    const { chatCompletionWithSystem } = await load();

    await expect(
      chatCompletionWithSystem({ system: "s", user: "u", use: "assistant" })
    ).rejects.toThrow("Incorrect API key");
    expect(create).toHaveBeenCalledTimes(1);
  });
});
