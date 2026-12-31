"use client";

import { ChevronDown, Loader2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CALLER_TYPE_LABEL } from "@/lib/crm/caller-type";
import { CALLER_OPTIONS } from "./caller-type-options";
import { useMarkCaller } from "./use-mark-caller";

/** "Who was this?" in the leads list, for a call nobody has identified yet. */
export function CallerTypeMenu({ leadId, who }: { leadId: string; who: string }) {
  const { mark, pending } = useMarkCaller(leadId);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={pending !== null}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Who was this call? ${who}`}
          className="mt-1 inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-cyan-600 px-1.5 py-0.5 text-meta font-medium text-white hover:bg-cyan-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
        >
          Who was this?
          {pending ? <Loader2 className="size-3 animate-spin" /> : <ChevronDown className="size-3" />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="leads-menu w-56" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel>Who was this call?</DropdownMenuLabel>
        {CALLER_OPTIONS.map((o) => (
          <DropdownMenuItem key={o.type} onSelect={() => void mark(o.type)} className="gap-2.5">
            <span className={`grid size-6 shrink-0 place-items-center rounded-md ${o.chip}`} aria-hidden>
              <o.icon className="size-3.5 text-white" />
            </span>
            <span>
              <span className="block font-medium">{CALLER_TYPE_LABEL[o.type]}</span>
              <span className="block text-meta text-muted-foreground">{o.hint}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
