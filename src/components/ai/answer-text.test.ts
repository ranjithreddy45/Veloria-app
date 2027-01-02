import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnswerText, parseAnswer } from "./answer-text";
import { chatRequestSchema } from "@/schemas/ai.schema";

describe("parseAnswer", () => {
  it("reads headings, bullets, numbers and gaps, without their symbols", () => {
    expect(parseAnswer("### Pipeline summary\n\n\n- **Open:** 189\n  - New: 12\n\n1. Call\n2) Visit\nDone.\n")).toEqual([
      { kind: "heading", text: "Pipeline summary" },
      { kind: "gap" },
      { kind: "item", marker: "•", level: 0, text: "**Open:** 189" },
      { kind: "item", marker: "•", level: 1, text: "New: 12" },
      { kind: "gap" },
      { kind: "item", marker: "1.", level: 0, text: "Call" },
      { kind: "item", marker: "2.", level: 0, text: "Visit" },
      { kind: "text", text: "Done." },
    ]);
  });

  it("shows a table as one line a row", () => {
    expect(parseAnswer("| Stage | Deals |\n|---|---:|\n| Open | 189 |")).toEqual([
      { kind: "text", text: "Stage · Deals" },
      { kind: "text", text: "Open · 189" },
    ]);
  });

  it("leaves amounts, dates and minus signs alone", () => {
    for (const text of ["-5% on last month", "12.5 lakh so far", "#1 priority", "03 Jan 2027 - evening"]) {
      expect(parseAnswer(text)).toEqual([{ kind: "text", text }]);
    }
  });

  it("shows bold, and never turns an answer into markup", () => {
    const html = renderToStaticMarkup(createElement(AnswerText, { content: "- **₹21 L** <img src=x>" }));
    expect(html).toContain("<strong>₹21 L</strong>");
    expect(html).toContain("&lt;img src=x&gt;");
  });

  it("drops single stars around words, but not in a sum", () => {
    const show = (content: string) => renderToStaticMarkup(createElement(AnswerText, { content }));
    expect(show("*Average is 50%.*")).toContain("<p>Average is 50%.</p>");
    expect(show("2*3*4 and 300 * 2")).toContain("2*3*4 and 300 * 2");
  });
});

describe("chatRequestSchema", () => {
  it("leaves out a blank reply instead of refusing the next question", () => {
    const parsed = chatRequestSchema.parse({
      messages: [
        { role: "user", content: "Show me the pipeline" },
        { role: "assistant", content: "" },
        { role: "user", content: "How many leads?" },
      ],
    });
    expect(parsed.messages.map((m) => m.content)).toEqual(["Show me the pipeline", "How many leads?"]);
  });

  it("still refuses a request with no question in it", () => {
    expect(chatRequestSchema.safeParse({ messages: [{ role: "user", content: "  " }] }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ messages: [] }).success).toBe(false);
  });
});
