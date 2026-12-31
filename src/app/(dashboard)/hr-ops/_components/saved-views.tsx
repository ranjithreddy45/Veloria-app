"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bookmark, X } from "lucide-react";
import { toast } from "sonner";
import { deleteView, saveView } from "@/actions/hr-ops-dashboard.actions";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

// A person's own saved filters for a dashboard page (owner only). Sits inside
// the "Filters" panel: the saved ones to open, and a box to save these filters.
export function SavedViews({ page, path, views, query }: { page: "home" | "recruitment" | "attention"; path: string; views: { id: string; name: string; query: string }[]; query: string }) {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    setBusy(true);
    const r = await saveView({ page, name, query });
    setBusy(false);
    if (!r.success) return void toast.error(r.error);
    setName("");
    toast.success("View saved");
    router.refresh();
  };
  const remove = async (id: string) => {
    const r = await deleteView(id);
    if (!r.success) return void toast.error(r.error);
    router.refresh();
  };
  return (
    <div className="space-y-2 border-t border-border pt-3 text-[13px]">
      {views.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground"><Bookmark className="size-4" aria-hidden /> My views</span>
          {views.map((v) => (
            <span key={v.id} className="inline-flex min-h-10 items-center gap-1 rounded-[10px] border border-border bg-card pl-3 pr-1">
              <Link href={`${path}?${v.query}`} className="inline-flex min-h-10 items-center font-semibold hover:text-primary">{v.name}</Link>
              <button type="button" onClick={() => remove(v.id)} className="inline-grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Remove saved view ${v.name}`}>
                <X className="size-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Name these filters" aria-label="Name for this view" className="h-10 min-w-0 flex-1 rounded-[10px] border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-ring/40 sm:w-56 sm:flex-none md:text-[13px]" />
        <button type="button" disabled={busy || !name.trim()} onClick={save} className={LOOK_BUTTON}>Save view</button>
      </div>
    </div>
  );
}
