"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bookmark, X } from "lucide-react";
import { toast } from "sonner";
import { deleteView, saveView } from "@/actions/hr-ops-dashboard.actions";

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
    <div className="space-y-2 border-t pt-3 text-detail">
      {views.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground"><Bookmark className="size-4" aria-hidden /> My views</span>
          {views.map((v) => (
            <span key={v.id} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1">
              <Link href={`${path}?${v.query}`} className="hover:underline">{v.name}</Link>
              <button type="button" onClick={() => remove(v.id)} className="rounded p-0.5 text-muted-foreground hover:bg-muted" aria-label={`Remove saved view ${v.name}`}>
                <X className="size-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Name these filters" aria-label="Name for this view" className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 sm:w-48 sm:flex-none" />
        <button type="button" disabled={busy || !name.trim()} onClick={save} className="h-9 rounded-md border px-3 hover:bg-muted/40 disabled:opacity-50">Save view</button>
      </div>
    </div>
  );
}
