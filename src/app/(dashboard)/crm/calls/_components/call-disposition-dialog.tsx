"use client";

import { useEffect, useState, useTransition } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { CheckIcon, ChevronsUpDownIcon, Loader2Icon, Phone, Plus } from "lucide-react";
import { logCall, searchContactsForCall } from "@/actions/call.actions";
import { toast } from "sonner";

const DISPOSITIONS = [
  { value: "COMPLETED", label: "Completed" },
  { value: "NO_ANSWER", label: "No Answer" },
  { value: "BUSY", label: "Busy" },
  { value: "VOICEMAIL", label: "Voicemail" },
  { value: "WRONG_NUMBER", label: "Wrong Number" },
  { value: "CALLBACK_REQUESTED", label: "Callback Requested" },
];

export function CallDispositionDialog({
  contactId,
  contactName,
  externalCallId,
  recordingUrl,
}: {
  contactId?: string;
  contactName?: string;
  externalCallId?: string;
  recordingUrl?: string;
}) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [direction, setDirection] = useState<"INBOUND" | "OUTBOUND">(
    "OUTBOUND"
  );
  const [disposition, setDisposition] = useState("");
  const [durationMin, setDurationMin] = useState("");
  const [durationSec, setDurationSec] = useState("");
  const [notes, setNotes] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [followUpNotes, setFollowUpNotes] = useState("");
  const [localContactId, setLocalContactId] = useState(contactId || "");
  const [pickedLabel, setPickedLabel] = useState("");

  const resetForm = () => {
    setDirection("OUTBOUND");
    setDisposition("");
    setDurationMin("");
    setDurationSec("");
    setNotes("");
    setFollowUpDate("");
    setFollowUpNotes("");
    if (!contactId) {
      setLocalContactId("");
      setPickedLabel("");
    }
  };

  const handleSubmit = () => {
    if (!localContactId) {
      toast.error("Choose the contact you spoke to.");
      return;
    }
    if (!disposition) {
      toast.error("Please select a disposition");
      return;
    }

    const durationSeconds =
      parseInt(durationMin || "0") * 60 + parseInt(durationSec || "0");

    startTransition(async () => {
      const result = await logCall({
        contactId: localContactId,
        direction,
        disposition: disposition as
          | "COMPLETED"
          | "NO_ANSWER"
          | "BUSY"
          | "VOICEMAIL"
          | "WRONG_NUMBER"
          | "CALLBACK_REQUESTED",
        durationSeconds,
        notes: notes || undefined,
        tags: [],
        followUpDate: followUpDate ? new Date(followUpDate) : null,
        followUpNotes: followUpNotes || undefined,
        externalCallId: externalCallId || undefined,
        recordingUrl: recordingUrl || undefined,
      });

      if (result.success) {
        toast.success("Call logged successfully");
        resetForm();
        setOpen(false);
      } else {
        toast.error(result.error || "Failed to log call");
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="gap-2">
          <Plus className="h-4 w-4" />
          Log Call
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[500px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Phone className="h-5 w-5" />
            {contactName ? `Log Call \u2014 ${contactName}` : "Log Call"}
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          {/* Contact picker (hidden if a contact was passed in) */}
          {!contactId && (
            <div className="space-y-2">
              <Label>Contact *</Label>
              <ContactPicker
                value={localContactId}
                label={pickedLabel}
                onPick={(id, label) => {
                  setLocalContactId(id);
                  setPickedLabel(label);
                }}
              />
            </div>
          )}

          {/* Direction */}
          <div className="space-y-2">
            <Label>Direction</Label>
            <div className="flex gap-2">
              <Button
                type="button"
                variant={direction === "OUTBOUND" ? "default" : "outline"}
                size="sm"
                onClick={() => setDirection("OUTBOUND")}
              >
                Outbound
              </Button>
              <Button
                type="button"
                variant={direction === "INBOUND" ? "default" : "outline"}
                size="sm"
                onClick={() => setDirection("INBOUND")}
              >
                Inbound
              </Button>
            </div>
          </div>

          {/* Disposition */}
          <div className="space-y-2">
            <Label>Disposition *</Label>
            <Select value={disposition} onValueChange={setDisposition}>
              <SelectTrigger>
                <SelectValue placeholder="Select disposition" />
              </SelectTrigger>
              <SelectContent>
                {DISPOSITIONS.map((d) => (
                  <SelectItem key={d.value} value={d.value}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Duration */}
          <div className="space-y-2">
            <Label>Duration</Label>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                placeholder="Min"
                min={0}
                value={durationMin}
                onChange={(e) => setDurationMin(e.target.value)}
                className="w-20"
              />
              <span className="text-sm text-muted-foreground">min</span>
              <Input
                type="number"
                placeholder="Sec"
                min={0}
                max={59}
                value={durationSec}
                onChange={(e) => setDurationSec(e.target.value)}
                className="w-20"
              />
              <span className="text-sm text-muted-foreground">sec</span>
            </div>
          </div>

          {/* Notes */}
          <div className="space-y-2">
            <Label>Notes</Label>
            <Textarea
              placeholder="Call notes..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
            />
          </div>

          {/* Follow-up */}
          <div className="space-y-2">
            <Label>Follow-up Date</Label>
            <Input
              type="datetime-local"
              value={followUpDate}
              onChange={(e) => setFollowUpDate(e.target.value)}
            />
          </div>

          {followUpDate && (
            <div className="space-y-2">
              <Label>Follow-up Notes</Label>
              <Textarea
                placeholder="Follow-up notes..."
                value={followUpNotes}
                onChange={(e) => setFollowUpNotes(e.target.value)}
                rows={2}
              />
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={isPending}>
            {isPending ? "Logging..." : "Log Call"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Search contacts by name or phone and keep the chosen one's id — reps never
// see or type an internal record id.
function ContactPicker({
  value,
  label,
  onPick,
}: {
  value: string;
  label: string;
  onPick: (id: string, label: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<
    { id: string; name: string; phone: string | null; company: string | null }[]
  >([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await searchContactsForCall(q);
        if (cancelled) return;
        if (res.success) {
          setResults(res.data);
          setError(null);
        } else {
          setResults([]);
          setError(res.error);
        }
      } catch {
        if (!cancelled) setError("Could not search contacts");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  return (
    // modal: lets the result list scroll while it sits inside the Dialog.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          <span className={value ? "truncate" : "truncate text-muted-foreground"}>
            {value ? label : "Search by name or phone"}
          </span>
          <ChevronsUpDownIcon className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Type a name or phone number..."
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2Icon className="size-4 animate-spin" />
                Searching...
              </div>
            ) : (
              <CommandEmpty>
                {error
                  ? error
                  : query.trim().length < 2
                    ? "Type at least 2 letters or digits."
                    : "No contact found."}
              </CommandEmpty>
            )}
            {!loading && results.length > 0 && (
              <CommandGroup>
                {results.map((c) => {
                  const text = c.phone ? `${c.name} · ${c.phone}` : c.name;
                  return (
                    <CommandItem
                      key={c.id}
                      value={c.id}
                      onSelect={() => {
                        onPick(c.id, text);
                        setOpen(false);
                      }}
                    >
                      <CheckIcon
                        className={value === c.id ? "mr-2 size-4 opacity-100" : "mr-2 size-4 opacity-0"}
                      />
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate">{c.name}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {[c.phone, c.company].filter(Boolean).join(" · ") || "No phone"}
                        </span>
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
