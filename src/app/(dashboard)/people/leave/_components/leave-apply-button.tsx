"use client";

import { Plus } from "lucide-react";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";

// The page's one main action, in the heading as in the owner's design. The
// apply dialog and its form live in LeaveHome (it also opens from the
// calendar), so this button only asks LeaveHome to open it.
export const LEAVE_APPLY_EVENT = "veloria:leave-apply";

export function LeaveApplyButton() {
  return (
    <button
      type="button"
      className={LOOK_BUTTON_MAIN}
      onClick={() => window.dispatchEvent(new Event(LEAVE_APPLY_EVENT))}
    >
      <Plus className="size-4" aria-hidden /> Apply for leave
    </button>
  );
}
