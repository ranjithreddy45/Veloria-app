"use client";

import * as React from "react";
import { LEAD_AREAS } from "@/lib/crm/areas";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { format } from "date-fns";
import { CalendarIcon, ChevronsUpDownIcon, CheckIcon, Loader2Icon } from "lucide-react";
import { leadSchema, leadEditSchema, normalizeLeadSlot, type LeadInput } from "@/schemas/lead.schema";
import { createLead, updateLead } from "@/actions/lead.actions";
import { LeadImagesField } from "./lead-images-field";
import { getDaySlotAvailability } from "@/actions/quotation-booking.actions";
import { EVENT_TYPES, LEAD_SOURCE_LABELS } from "@/lib/constants";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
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
import { Calendar } from "@/components/ui/calendar";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

const NO_AREA = "__no_area__";

// ============================================================
// LeadForm Props
// ============================================================

interface LeadData {
  id: string;
  title: string;
  contactId: string;
  source: string;
  eventType: string | null;
  eventDate: Date | string | null;
  guestCount: number | null;
  estimatedValue: number | null;
  preferredVenueId: string | null;
  area?: string | null;
  assignedToId?: string | null;
  slot: string | null;
  vegNonVeg: string | null;
  perPlateBudget: number | null;
  description: string | null;
  images?: string[] | null;
}

interface LeadFormProps {
  contacts: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  }[];
  venues?: { id: string; name: string }[];
  users?: { id: string; name: string | null }[];
  lead?: LeadData;
}

// ============================================================
// LeadForm Component
// ============================================================

export function LeadForm({ contacts, venues = [], users = [], lead }: LeadFormProps) {
  // Owner rule (lib/crm/owner-rule): only a Sales Head (leads:assign) picks
  // anyone; others may leave it to the rules or take an unowned lead.
  const { user: viewer } = useCurrentUser();
  const canAssign = !!viewer?.role && hasPermission(viewer.role, "leads:assign");
  const currentOwner = lead?.assignedToId ?? null;
  const ownerOptions = canAssign
    ? users
    : users.filter((u) => u.id === currentOwner || (!currentOwner && u.id === viewer?.id));
  const ownerLocked = !canAssign && !!currentOwner;
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, setIsPending] = React.useState(false);
  const [contactOpen, setContactOpen] = React.useState(false);
  const [images, setImages] = React.useState<string[]>(lead?.images ?? []);

  const isEditing = !!lead;
  // An imported slot that isn't Lunch/Dinner ("Full day") is kept and shown as
  // its own option on edit, so it neither blocks the save nor gets wiped.
  const storedSlot = normalizeLeadSlot(lead?.slot);
  const extraSlotOption = storedSlot && storedSlot !== "Lunch" && storedSlot !== "Dinner" ? storedSlot : null;
  const preselectedContactId = lead?.contactId ?? searchParams.get("contactId") ?? "";

  const form = useForm<LeadInput>({
    // Edit skips the "event date can't be in the past" rule — see leadEditSchema.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver:zodResolver(isEditing ? leadEditSchema : leadSchema) as any,
    defaultValues: {
      title: lead?.title ?? "",
      contactId: preselectedContactId,
      source: (lead?.source ?? "WEBSITE") as LeadInput["source"],
      eventType: lead?.eventType ?? "",
      eventDate: lead?.eventDate ? new Date(lead.eventDate) : null,
      guestCount: lead?.guestCount ?? null,
      estimatedValue: lead?.estimatedValue ?? null,
      preferredVenueId: lead?.preferredVenueId ?? "",
      area: lead?.area ?? "",
      assignedToId: lead?.assignedToId ?? "",
      slot: storedSlot as LeadInput["slot"],
      vegNonVeg: (lead?.vegNonVeg ?? "") as LeadInput["vegNonVeg"],
      perPlateBudget: lead?.perPlateBudget ?? null,
      description: lead?.description ?? "",
    },
  });

  async function onSubmit(data: LeadInput) {
    setIsPending(true);
    try {
      const payload = { ...data, images };
      const result = isEditing
        ? await updateLead(lead.id, payload)
        : await createLead(payload);
      if (result.success) {
        toast.success(isEditing ? "Lead updated successfully" : "Lead created successfully");
        router.push(isEditing ? `/leads/${lead.id}` : "/leads");
        router.refresh();
      } else {
        // Surface server-side field errors back onto the form so the user sees
        // exactly which field was rejected (S-7).
        const details = (result as { details?: Record<string, string[] | undefined> }).details;
        if (details) {
          for (const [name, messages] of Object.entries(details)) {
            if (messages?.[0]) {
              form.setError(name as keyof LeadInput, { type: "server", message: messages[0] });
            }
          }
        }
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setIsPending(false);
    }
  }

  // react-hook-form silently blocks submit when client validation fails; without
  // this the user gets no feedback on an empty/invalid form. Surface a toast and
  // focus the first offending field (S-7). Inline <FormMessage/> errors also show.
  function onInvalid(errors: Record<string, unknown>) {
    const count = Object.keys(errors).length;
    toast.error(
      count === 1
        ? "Please fix the highlighted field before saving."
        : `Please fix ${count} highlighted fields before saving.`
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit, onInvalid)} className="space-y-6">
        {/* Lead Details */}
        <Card>
          <CardHeader>
            <CardTitle>Lead Details</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Title *</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="e.g., Sharma Wedding Reception"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Contact Combobox */}
            <FormField
              control={form.control}
              name="contactId"
              render={({ field }) => (
                <FormItem className="flex flex-col">
                  <FormLabel>Contact *</FormLabel>
                  <Popover open={contactOpen} onOpenChange={setContactOpen}>
                    <PopoverTrigger asChild>
                      <FormControl>
                        <Button
                          variant="outline"
                          role="combobox"
                          aria-expanded={contactOpen}
                          className={cn(
                            "w-full justify-between",
                            !field.value && "text-muted-foreground"
                          )}
                        >
                          {field.value
                            ? (() => {
                                const c = contacts.find(
                                  (c) => c.id === field.value
                                );
                                return c
                                  ? `${c.firstName} ${c.lastName}`
                                  : "Select contact";
                              })()
                            : "Select contact"}
                          <ChevronsUpDownIcon className="ml-2 size-4 shrink-0 opacity-50" />
                        </Button>
                      </FormControl>
                    </PopoverTrigger>
                    <PopoverContent className="w-[400px] p-0" align="start">
                      <Command>
                        <CommandInput placeholder="Search contacts..." />
                        <CommandList>
                          <CommandEmpty>No contacts found.</CommandEmpty>
                          <CommandGroup>
                            {contacts.map((contact) => (
                              <CommandItem
                                key={contact.id}
                                value={`${contact.firstName} ${contact.lastName} ${contact.email ?? ""}`}
                                onSelect={() => {
                                  field.onChange(contact.id);
                                  setContactOpen(false);
                                }}
                              >
                                <CheckIcon
                                  className={cn(
                                    "mr-2 size-4",
                                    field.value === contact.id
                                      ? "opacity-100"
                                      : "opacity-0"
                                  )}
                                />
                                <div>
                                  <p className="text-sm font-medium">
                                    {contact.firstName} {contact.lastName}
                                  </p>
                                  <p className="text-muted-foreground text-xs">
                                    {contact.email ?? contact.phone ?? "No contact info"}
                                  </p>
                                </div>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Source */}
            <FormField
              control={form.control}
              name="source"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Source</FormLabel>
                  <Select
                    onValueChange={field.onChange}
                    value={field.value}
                  >
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select source" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {Object.entries(LEAD_SOURCE_LABELS).map(
                        ([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        {/* Event Information */}
        <Card>
          <CardHeader>
            <CardTitle>Event Information</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="eventType"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Occasion</FormLabel>
                  <Select
                    onValueChange={field.onChange}
                    value={field.value ?? ""}
                  >
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select occasion" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {EVENT_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {type}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Event Date */}
            <FormField
              control={form.control}
              name="eventDate"
              render={({ field }) => (
                <FormItem className="flex flex-col">
                  <FormLabel>Event Date</FormLabel>
                  <Popover>
                    <PopoverTrigger asChild>
                      <FormControl>
                        <Button
                          variant="outline"
                          className={cn(
                            "w-full justify-start text-left font-normal",
                            !field.value && "text-muted-foreground"
                          )}
                        >
                          <CalendarIcon className="mr-2 size-4" />
                          {field.value
                            ? format(new Date(field.value), "dd MMM yyyy")
                            : "Pick a date"}
                        </Button>
                      </FormControl>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={field.value ? new Date(field.value) : undefined}
                        onSelect={field.onChange}
                        disabled={
                          isEditing
                            ? undefined
                            : (date) => date < new Date(new Date().setHours(0, 0, 0, 0))
                        }
                      />
                    </PopoverContent>
                  </Popover>
                  {field.value && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto self-start p-0 text-xs text-muted-foreground"
                      onClick={() => field.onChange(null)}
                    >
                      Clear date
                    </Button>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="guestCount"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Guest Count</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      placeholder="e.g., 200"
                      value={field.value ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        field.onChange(val ? parseInt(val, 10) : null);
                      }}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="estimatedValue"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Estimated Value</FormLabel>
                  <div className="relative">
                    <span className="text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 text-sm">
                      &#8377;
                    </span>
                    <FormControl>
                      <Input
                        type="number"
                        min={0}
                        placeholder="e.g., 500000"
                        className="pl-8"
                        value={field.value ?? ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          field.onChange(val ? parseFloat(val) : null);
                        }}
                      />
                    </FormControl>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Preferred Venue */}
            <FormField
              control={form.control}
              name="preferredVenueId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Preferred Venue</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value ?? ""}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select venue" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {venues.map((v) => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Area — where in Bengaluru; new leads are allocated by it */}
            <FormField
              control={form.control}
              name="area"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Area</FormLabel>
                  <Select
                    onValueChange={(v) => field.onChange(v === NO_AREA ? "" : v)}
                    value={field.value || NO_AREA}
                  >
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Not known" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value={NO_AREA}>Not known</SelectItem>
                      {LEAD_AREAS.map((a) => (
                        <SelectItem key={a.key} value={a.key}>
                          {a.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Slot */}
            <FormField
              control={form.control}
              name="slot"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Slot</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value ?? ""}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Lunch / Dinner" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="Lunch">Lunch</SelectItem>
                      <SelectItem value="Dinner">Dinner</SelectItem>
                      {extraSlotOption && (
                        <SelectItem value={extraSlotOption}>{extraSlotOption}</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                  <SlotAvailabilityHint
                    venueId={form.watch("preferredVenueId")}
                    eventDate={form.watch("eventDate")}
                    slot={field.value}
                  />
                </FormItem>
              )}
            />

            {/* Veg / Non-Veg */}
            <FormField
              control={form.control}
              name="vegNonVeg"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Preferred Food</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value ?? ""}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select preference" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="Veg">Veg</SelectItem>
                      <SelectItem value="Non Veg">Non Veg</SelectItem>
                      <SelectItem value="Both">Both</SelectItem>
                      <SelectItem value="Custom">Custom</SelectItem>
                      <SelectItem value="None">None</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Assigned to */}
            <FormField
              control={form.control}
              name="assignedToId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Assigned to</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value || undefined} disabled={ownerLocked}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Auto-assign by rules" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {ownerOptions.length === 0 ? (
                        <div className="px-2 py-1.5 text-detail text-muted-foreground">
                          No assignable users.
                        </div>
                      ) : (
                        ownerOptions.map((u) => (
                          <SelectItem key={u.id} value={u.id}>{u.name ?? "Unnamed"}</SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Per-plate budget */}
            <FormField
              control={form.control}
              name="perPlateBudget"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Per-plate Budget</FormLabel>
                  <div className="relative">
                    <span className="text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 text-sm">
                      &#8377;
                    </span>
                    <FormControl>
                      <Input
                        type="number"
                        placeholder="e.g., 1200"
                        className="pl-8"
                        value={field.value ?? ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          field.onChange(val ? parseFloat(val) : null);
                        }}
                      />
                    </FormControl>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Description</FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder="Additional details about this lead..."
                      rows={4}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        {/* Images */}
        <Card>
          <CardHeader>
            <CardTitle>Images</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <LeadImagesField value={images} onChange={setImages} />
          </CardContent>
        </Card>

        {/* Actions */}
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={isPending}>
            {isPending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
            {isEditing ? "Update Lead" : "Create Lead"}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => router.back()}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Form>
  );
}

// Live availability check for the chosen venue + date + slot (lead form item D).
// Lunch → Afternoon, Dinner → Evening; suggests free slots if the pick is taken.
function SlotAvailabilityHint({
  venueId,
  eventDate,
  slot,
}: {
  venueId?: string | null;
  eventDate?: Date | string | null;
  slot?: string | null;
}) {
  const [state, setState] = React.useState<
    | { loading: true }
    | { loading: false; available: boolean; reason: string | null; alternates: string[] }
    | null
  >(null);

  React.useEffect(() => {
    if (!venueId || !eventDate || !slot) {
      setState(null);
      return;
    }
    const d = eventDate instanceof Date ? eventDate : new Date(eventDate);
    if (Number.isNaN(d.getTime())) {
      setState(null);
      return;
    }
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const want = slot === "Dinner" ? "EVENING" : "AFTERNOON";
    let cancelled = false;
    setState({ loading: true });
    getDaySlotAvailability(venueId, iso)
      .then((res) => {
        if (cancelled) return;
        if (!res.success) {
          setState(null);
          return;
        }
        const mine = res.data.find((s) => s.slot === want);
        const free = res.data.filter((s) => s.available).map((s) => s.label);
        setState({ loading: false, available: !!mine?.available, reason: mine?.reason ?? null, alternates: free });
      })
      .catch(() => {
        if (!cancelled) setState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [venueId, eventDate, slot]);

  if (!state) return null;
  if (state.loading) return <p className="mt-1 text-xs text-muted-foreground">Checking availability…</p>;
  if (state.available)
    return <p className="text-success mt-1 text-xs">✓ {slot} slot looks available on this date.</p>;
  return (
    <p className="text-warning mt-1 text-xs">
      This slot may be taken{state.reason ? ` (${state.reason})` : ""}.
      {state.alternates.length ? ` Free: ${state.alternates.join(", ")}.` : " No slots free that day."}
    </p>
  );
}
