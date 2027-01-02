import { Fragment, type ReactNode } from "react";

// The model writes light markdown (bold, headings, lists, now and then a table).
// This shows it as tidy text. Everything is rendered as React text, so nothing
// in an answer can become markup of its own.

export type AnswerLine =
  | { kind: "heading"; text: string }
  | { kind: "item"; marker: string; level: number; text: string }
  | { kind: "text"; text: string }
  | { kind: "gap" };

/** Splits an answer into lines, each with what it is. */
export function parseAnswer(content: string): AnswerLine[] {
  const lines: AnswerLine[] = [];
  for (const raw of content.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    const bullet = /^(\s*)[-*•]\s+(.+)$/.exec(raw);
    const numbered = /^(\s*)(\d{1,3})[.)]\s+(.+)$/.exec(raw);

    if (!line || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      // One gap at most between two lines, and none at the top.
      if (lines.length && lines[lines.length - 1].kind !== "gap") lines.push({ kind: "gap" });
    } else if (heading) {
      lines.push({ kind: "heading", text: heading[1].replace(/\*\*/g, "") });
    } else if (bullet) {
      lines.push({ kind: "item", marker: "•", level: bullet[1].length >= 2 ? 1 : 0, text: bullet[2] });
    } else if (numbered) {
      lines.push({ kind: "item", marker: `${numbered[2]}.`, level: numbered[1].length >= 2 ? 1 : 0, text: numbered[3] });
    } else if (/^\|.*\|$/.test(line)) {
      // A table does not fit a phone: show each row as one line.
      const cells = line.slice(1, -1).split("|").map((cell) => cell.trim());
      if (cells.every((cell) => /^:?-+:?$/.test(cell))) continue;
      lines.push({ kind: "text", text: cells.filter(Boolean).join(" · ") });
    } else {
      lines.push({ kind: "text", text: line });
    }
  }
  while (lines.length && lines[lines.length - 1].kind === "gap") lines.pop();
  return lines;
}

/** Shows **bold** as bold and *light emphasis* as plain words. */
function withBold(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.length > 4 && part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : (
      <Fragment key={i}>{part.replace(/(?<![\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g, "$1")}</Fragment>
    )
  );
}

export function AnswerText({ content }: { content: string }) {
  return (
    <div className="space-y-1 whitespace-normal break-words leading-relaxed">
      {parseAnswer(content).map((line, i) => {
        if (line.kind === "gap") return <div key={i} className="h-1" />;
        if (line.kind === "heading") {
          return (
            <p key={i} className="font-semibold">
              {line.text}
            </p>
          );
        }
        if (line.kind === "item") {
          return (
            <div key={i} className={line.level ? "flex gap-2 pl-4" : "flex gap-2"}>
              <span className="shrink-0 text-muted-foreground">{line.marker}</span>
              <span className="min-w-0">{withBold(line.text)}</span>
            </div>
          );
        }
        return <p key={i}>{withBold(line.text)}</p>;
      })}
    </div>
  );
}
