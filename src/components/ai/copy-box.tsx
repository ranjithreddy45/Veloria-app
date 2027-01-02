"use client";

import { useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Text the assistant wrote to be copied. It is only ever copied, never sent. */
export function CopyBox({ text }: { text: string }) {
  const [state, setState] = useState<"ready" | "copied" | "failed">("ready");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("ready"), 2500);
  };

  return (
    <div className="my-2 rounded-lg border bg-background p-3">
      <p className="select-text whitespace-pre-wrap break-words">{text}</p>
      <Button type="button" variant="outline" size="sm" className="mt-3" onClick={copy}>
        {state === "copied" ? <CheckIcon className="mr-2 size-4" /> : <CopyIcon className="mr-2 size-4" />}
        <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Press and hold the text to copy" : "Copy"}</span>
      </Button>
    </div>
  );
}
