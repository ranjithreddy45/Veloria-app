"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { reviewDeletedLeads } from "@/actions/sales-accountability.actions";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import { Checkbox } from "@/components/ui/checkbox";

export interface ReviewRow {
  id: string;
  customer: string;
  line: string;
  deleted: string;
  /** Deleted by the viewer: somebody else has to agree. */
  own: boolean;
}

const plural = (n: number) => `${n} lead${n === 1 ? "" : "s"}`;

export function ReviewList({ rows }: { rows: ReviewRow[] }) {
  const router = useRouter();
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const all = rows.length > 0 && picked.size === rows.length;

  async function decide(ids: string[], decision: "AGREED" | "RESTORED") {
    setBusy(true);
    try {
      const r = await reviewDeletedLeads(ids, decision);
      if (!r.success) return void toast.error(r.error);
      const { done, own } = r.data;
      if (done > 0) toast.success(decision === "AGREED" ? `${plural(done)} will stay deleted` : `${plural(done)} brought back`);
      if (own > 0) toast.warning(`You deleted ${plural(own)} yourself. Somebody else has to agree.`);
      else if (done < ids.length) toast.warning(`${plural(ids.length - done)} could not be changed.`);
      setPicked(new Set());
      router.refresh();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (rows.length === 0) return <p className="text-body text-muted-foreground">Nothing to review here.</p>;
  return (
    <Card>
      <CardContent className="p-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3">
          <label className="flex min-h-9 items-center gap-3 text-body font-medium">
            <Checkbox className="tap-exempt" checked={all ? true : picked.size > 0 ? "indeterminate" : false} onCheckedChange={() => setPicked(all ? new Set() : new Set(rows.map((r) => r.id)))} />
            {picked.size > 0 ? `${picked.size} picked` : "Pick all on this page"}
          </label>
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="outline" disabled={busy || picked.size === 0} onClick={() => void decide([...picked], "RESTORED")}>
              Bring back
            </Button>
            <Button size="sm" disabled={busy || picked.size === 0} onClick={() => void decide([...picked], "AGREED")}>
              Keep deleted
            </Button>
          </div>
        </div>
        <ul className="divide-y">
          {rows.map((r) => (
            <li key={r.id}>
              <label className="flex cursor-pointer items-start gap-3 px-4 py-3 text-body hover:bg-muted/40">
                <Checkbox
                  className="tap-exempt mt-1"
                  checked={picked.has(r.id)}
                  onCheckedChange={(on) =>
                    setPicked((p) => {
                      const next = new Set(p);
                      if (on) next.add(r.id);
                      else next.delete(r.id);
                      return next;
                    })
                  }
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block font-medium">{r.customer}</span>
                  <span className="block text-muted-foreground">{r.line}</span>
                  <span className="block break-words text-muted-foreground">
                    {r.deleted}
                    {r.own && " (you: somebody else has to agree)"}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
