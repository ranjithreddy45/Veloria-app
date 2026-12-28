"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { restoreRemovedQuotation } from "@/actions/quote-removal.actions";
import { Button } from "@/components/ui/button";

export function PutBackButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  async function go() {
    setBusy(true);
    try {
      const r = await restoreRemovedQuotation(id);
      if (!r.success) return void toast.error(r.error);
      toast.success(`${r.data.quoteNumber} is back`);
      router.refresh();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void go()}>
      {busy && <Loader2 className="size-4 animate-spin" />}
      Put back
    </Button>
  );
}
