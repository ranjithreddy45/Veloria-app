import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import { CopyBox } from "./copy-box";

// The model writes light markdown (bold, headings, lists, now and then a table).
// This shows it as tidy text. Everything is rendered as React text, so nothing
// in an answer can become markup of its own. Two things are more than text: a
// link to a page of this app, and a box of text to copy (a ``` block).

export type AnswerLine =
  | { kind: "heading"; text: string }
  | { kind: "item"; marker: string; level: number; text: string }
  | { kind: "text"; text: string }
  | { kind: "copy"; text: string }
  | { kind: "gap" };

/** Splits an answer into lines, each with what it is. */
export function parseAnswer(content: string): AnswerLine[] {
  const lines: AnswerLine[] = [];
  let box: string[] | null = null;
  const closeBox = () => {
    const text = box?.join("\n").trim();
    if (text) lines.push({ kind: "copy", text });
    box = null;
  };
  for (const raw of content.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (/^```[\w-]*$/.test(line)) {
      if (box) closeBox();
      else box = [];
      continue;
    }
    if (box) {
      box.push(raw.trimEnd());
      continue;
    }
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
  // Still being written, or never closed: show what there is.
  closeBox();
  while (lines.length && lines[lines.length - 1].kind === "gap") lines.pop();
  return lines;
}

/** The address if it is a page of this app, else null. "//x" and "/\x" would leave it. */
export function appPath(href: string): string | null {
  return /^\/(?![/\\])[^\s\\]*$/.test(href) && !/^\/api(\/|$)|\.\./i.test(href) ? href : null;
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

/** Links to pages of this app work; a link to anywhere else stays as its words. */
function withLinks(text: string, onNavigate?: () => void): ReactNode {
  // **[Name](/leads/x)** reads the same as [**Name**](/leads/x).
  const tidy = text.replace(/\*\*(\[[^\]]+\]\([^()\s]+\))\*\*/g, "$1");
  return tidy.split(/(\[[^\]]+\]\([^()\s]+\))/g).map((part, i) => {
    const link = /^\[([^\]]+)\]\(([^()\s]+)\)$/.exec(part);
    if (!link) return <Fragment key={i}>{withBold(part)}</Fragment>;
    const words = link[1].replace(/\*\*/g, "");
    const href = appPath(link[2]);
    if (!href) return <Fragment key={i}>{words}</Fragment>;
    return (
      <Link key={i} href={href} prefetch={false} onClick={onNavigate} className="font-medium text-primary underline underline-offset-2">
        {words}
      </Link>
    );
  });
}

/** onNavigate runs when a link is tapped, so the chat can get out of the way. */
export function AnswerText({ content, onNavigate }: { content: string; onNavigate?: () => void }) {
  return (
    <div className="space-y-1 whitespace-normal break-words leading-relaxed">
      {parseAnswer(content).map((line, i) => {
        if (line.kind === "gap") return <div key={i} className="h-1" />;
        if (line.kind === "copy") return <CopyBox key={i} text={line.text} />;
        if (line.kind === "heading") {
          return (
            <p key={i} className="font-semibold">
              {withLinks(line.text, onNavigate)}
            </p>
          );
        }
        if (line.kind === "item") {
          return (
            <div key={i} className={line.level ? "flex gap-2 pl-4" : "flex gap-2"}>
              <span className="shrink-0 text-muted-foreground">{line.marker}</span>
              <span className="min-w-0">{withLinks(line.text, onNavigate)}</span>
            </div>
          );
        }
        return <p key={i}>{withLinks(line.text, onNavigate)}</p>;
      })}
    </div>
  );
}
