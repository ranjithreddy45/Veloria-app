"use client";

// ============================================================
// The two inline cost fields on Finance's Costs page: one for a catalogue
// package's vendor price, one for a line of a closed booking. Each saves on
// Enter or the button, then refreshes the page so the margin recomputes.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { setPackageCost, setQuoteLineCost } from "@/actions/sales-margin.actions";

function useSave() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const save = (run: () => Promise<{ success: true } | { success: false; error: string }>, done: string) =>
    start(async () => {
      const r = await run();
      if (r.success) {
        toast.success(done);
        router.refresh();
      } else toast.error(r.error);
    });
  return { pending, save };
}

const parse = (s: string): number | null => {
  const n = Number(s.replace(/[,\s₹]/g, ""));
  return s.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : null;
};

export function PackageCostForm({ id, name }: { id: string; name: string }) {
  const [v, setV] = React.useState("");
  const { pending, save } = useSave();
  const submit = () => {
    const n = parse(v);
    if (n == null) return toast.error("Enter a cost of ₹0 or more");
    save(() => setPackageCost(id, n), `Cost saved for ${name}`);
  };
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="₹ per unit" aria-label={`Cost per unit of ${name}`} className="h-8 w-28 text-right max-sm:h-10" disabled={pending} />
      {/* A quiet button: a list of rows must not be a wall of wine buttons. */}
      <Button type="submit" size="sm" variant="outline" className="max-sm:h-10" disabled={pending || v.trim() === ""}>
        Save
      </Button>
    </form>
  );
}

export function LineCostForm({ quotationId, lineKey, label, current, recorded }: { quotationId: string; lineKey: string; label: string; current: number | null; recorded: boolean }) {
  const [v, setV] = React.useState(recorded && current != null ? String(current) : "");
  const { pending, save } = useSave();
  const submit = () => {
    const n = parse(v);
    if (n == null) return toast.error("Enter a cost of ₹0 or more");
    save(() => setQuoteLineCost(quotationId, lineKey, n), `Cost saved for ${label}`);
  };
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder={current == null ? "₹ for this line" : "₹ to override"} aria-label={`Cost of ${label}`} className="h-8 w-28 text-right max-sm:h-10" disabled={pending} />
      <Button type="submit" size="sm" variant="outline" className="max-sm:h-10" disabled={pending || v.trim() === ""}>
        Save
      </Button>
      {recorded && (
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => save(() => setQuoteLineCost(quotationId, lineKey, null), `Cost removed for ${label}`)}>
          Remove
        </Button>
      )}
    </form>
  );
}
