"use client";

import { Plus } from "lucide-react";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";

// My KRA's one main action, in the page heading as in the owner's design. The
// upload form and its state live in KraDocumentsPanel (formOnDemand), so this
// button only asks the panel to open the form.
export const KRA_UPLOAD_EVENT = "veloria:kra-upload";

export function KraUploadButton() {
  return (
    <button
      type="button"
      className={LOOK_BUTTON_MAIN}
      onClick={() => window.dispatchEvent(new Event(KRA_UPLOAD_EVENT))}
    >
      <Plus className="size-4" aria-hidden /> Add document
    </button>
  );
}
