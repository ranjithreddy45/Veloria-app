"use client";

import { Choice } from "@/components/crm/next-step-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NOTE_MAX, UNPAID_REASONS, type UnpaidAnswer } from "@/lib/sales-ops/rules";

/** "Why is there no payment yet?" The same questions in the Won dialog and on a Won lead's page. */
export function UnpaidFields({ value, onChange }: { value: UnpaidAnswer; onChange: (v: UnpaidAnswer) => void }) {
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <p className="text-body font-medium">No payment is recorded yet. Why? *</p>
        <div role="group" aria-label="Why there is no payment yet" className="grid grid-cols-2 gap-2">
          {UNPAID_REASONS.map((r) => (
            <Choice key={r.value} on={value.reason === r.value} onClick={() => onChange({ ...value, reason: r.value })} wrap>
              {r.label}
            </Choice>
          ))}
        </div>
      </div>
      {value.reason && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="unpaid-on">Payment date{value.reason === "PAYING_ON_DATE" ? " *" : " (if known)"}</Label>
            <Input id="unpaid-on" type="date" value={value.expectedOn ?? ""} onChange={(e) => onChange({ ...value, expectedOn: e.target.value || null })} />
          </div>
          <Textarea
            rows={2}
            maxLength={NOTE_MAX}
            aria-label="Note"
            placeholder={value.reason === "OTHER" ? "What happened? *" : "Note (optional)"}
            value={value.note ?? ""}
            onChange={(e) => onChange({ ...value, note: e.target.value })}
          />
        </>
      )}
    </div>
  );
}
