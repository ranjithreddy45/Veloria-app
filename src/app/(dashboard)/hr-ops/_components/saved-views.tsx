"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bookmark, X } from "lucide-react";
import { toast } from "sonner";
import { deleteView, saveView } from "@/actions/hr-ops-dashboard.actions";

// A person's own saved filters for a dashboard page (owner only).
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
    <div className="flex flex-wrap items-center gap-2 text-detail">
      <Bookmark className="size-4 text-muted-foreground" aria-hidden />
      {views.length === 0 && <span className="text-muted-foreground">No saved views yet.</span>}
      {views.map((v) => (
        <span key={v.id} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1">
          <Link href={`${path}?${v.query}`} className="hover:underline">{v.name}</Link>
          <button type="button" onClick={() => remove(v.id)} className="rounded p-0.5 text-muted-foreground hover:bg-muted" aria-label={`Remove saved view ${v.name}`}>
            <X className="size-3.5" />
          </button>
        </span>
      ))}
      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Name this view" aria-label="Name for this view" className="h-8 w-40 rounded-md border bg-background px-2" />
      <button type="button" disabled={busy || !name.trim()} onClick={save} className="h-8 rounded-md border px-2 hover:bg-muted/40 disabled:opacity-50">Save view</button>
    </div>
  );
}
