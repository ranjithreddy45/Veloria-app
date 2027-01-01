"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  PlusIcon,
  PlayIcon,
  Loader2Icon,
  ClipboardListIcon,
  FileTextIcon,
  XIcon,
} from "lucide-react";

import {
  createTaskTemplate,
  applyTemplate,
  getBookingsForSelect,
} from "@/actions/task.actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, ListRow, ListSearch, SectionCard } from "@/components/ui/list-card";
import { LOOK_BUTTON_MAIN, LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// ============================================================
// Types
// ============================================================

interface TemplateData {
  id: string;
  name: string;
  description: string | null;
  items: unknown; // JSON
  createdAt: Date;
  updatedAt: Date;
}

interface TemplateItem {
  title: string;
  priority?: string;
}

interface TemplateListProps {
  templates: TemplateData[];
  /** The "?" hint beside the page title, built by the server page. */
  help?: React.ReactNode;
}

// ============================================================
// Component
// ============================================================

export function TemplateList({ templates, help }: TemplateListProps) {
  const router = useRouter();

  // Create Template Dialog State
  const [createOpen, setCreateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateDesc, setTemplateDesc] = useState("");
  const [templateItems, setTemplateItems] = useState<TemplateItem[]>([
    { title: "", priority: "MEDIUM" },
  ]);
  const [isCreating, setIsCreating] = useState(false);

  // Apply Template Dialog State
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyTemplateId, setApplyTemplateId] = useState<string | null>(null);
  const [bookings, setBookings] = useState<
    { id: string; eventName: string; bookingNumber: string }[]
  >([]);
  const [selectedBookingId, setSelectedBookingId] = useState<string>("");
  const [isApplying, setIsApplying] = useState(false);
  const [isLoadingBookings, setIsLoadingBookings] = useState(false);

  // The list on the left, the chosen template on the right.
  const [query, setQuery] = useState("");
  const [chosenId, setChosenId] = useState<string | null>(null);
  const detailRef = React.useRef<HTMLElement>(null);
  const q = query.trim().toLowerCase();
  const shownTemplates = q
    ? templates.filter((t) => `${t.name} ${t.description ?? ""}`.toLowerCase().includes(q))
    : templates;
  const chosen = shownTemplates.find((t) => t.id === chosenId) ?? shownTemplates[0] ?? null;
  const chosenItems = chosen ? (chosen.items as TemplateItem[]) || [] : [];
  const choose = (id: string) => {
    setChosenId(id);
    // On a phone the template opens under the list: bring it into view.
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };

  const handleAddItem = () => {
    setTemplateItems([...templateItems, { title: "", priority: "MEDIUM" }]);
  };

  const handleRemoveItem = (index: number) => {
    setTemplateItems(templateItems.filter((_, i) => i !== index));
  };

  const handleItemChange = (
    index: number,
    field: keyof TemplateItem,
    value: string
  ) => {
    const updated = [...templateItems];
    updated[index] = { ...updated[index], [field]: value };
    setTemplateItems(updated);
  };

  const handleCreateTemplate = async () => {
    if (!templateName.trim()) {
      toast.error("Template name is required");
      return;
    }

    const validItems = templateItems.filter((item) => item.title.trim());
    if (validItems.length === 0) {
      toast.error("Add at least one task item");
      return;
    }

    setIsCreating(true);
    try {
      const result = await createTaskTemplate({
        name: templateName.trim(),
        description: templateDesc.trim() || undefined,
        items: validItems,
      });

      if (result.success) {
        toast.success("Template created");
        setCreateOpen(false);
        setTemplateName("");
        setTemplateDesc("");
        setTemplateItems([{ title: "", priority: "MEDIUM" }]);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to create template");
    } finally {
      setIsCreating(false);
    }
  };

  const handleOpenApply = async (templateId: string) => {
    setApplyTemplateId(templateId);
    setApplyOpen(true);
    setIsLoadingBookings(true);

    try {
      const result = await getBookingsForSelect();
      if (result.success) {
        setBookings(result.data);
      }
    } catch {
      // Ignore
    } finally {
      setIsLoadingBookings(false);
    }
  };

  const handleApplyTemplate = async () => {
    if (!applyTemplateId) return;

    setIsApplying(true);
    try {
      const result = await applyTemplate(
        applyTemplateId,
        selectedBookingId || undefined
      );

      if (result.success) {
        toast.success("Template applied! Tasks have been created.");
        setApplyOpen(false);
        setApplyTemplateId(null);
        setSelectedBookingId("");
        router.push("/tasks");
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to apply template");
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* The heading is drawn here, not in the page, so the "Create template"
          button (it opens this component's dialog) sits level with the title. */}
      <PageHeader
        title="Task Templates"
        help={help}
        description="Build repeatable checklists and add them to a booking."
      >
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <button type="button" className={LOOK_BUTTON_MAIN}>
              <PlusIcon className="size-4" aria-hidden />
              Create template
            </button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>Create task template</DialogTitle>
              <DialogDescription>
                Define a reusable set of tasks for common workflows.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <label className="text-sm font-medium">Template name *</label>
                <Input
                  placeholder="e.g. Wedding setup checklist"
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Description</label>
                <Textarea
                  placeholder="Describe this template"
                  value={templateDesc}
                  onChange={(e) => setTemplateDesc(e.target.value)}
                  rows={2}
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Task items</label>
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {templateItems.map((item, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <Input
                        placeholder={`Task ${index + 1} title`}
                        value={item.title}
                        onChange={(e) =>
                          handleItemChange(index, "title", e.target.value)
                        }
                        className="flex-1 h-8 text-sm"
                      />
                      <Select
                        value={item.priority || "MEDIUM"}
                        onValueChange={(val) =>
                          handleItemChange(index, "priority", val)
                        }
                      >
                        <SelectTrigger className="w-28 h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="LOW">Low</SelectItem>
                          <SelectItem value="MEDIUM">Medium</SelectItem>
                          <SelectItem value="HIGH">High</SelectItem>
                          <SelectItem value="URGENT">Urgent</SelectItem>
                        </SelectContent>
                      </Select>
                      {templateItems.length > 1 && (
                        <button
                          onClick={() => handleRemoveItem(index)}
                          className="shrink-0 rounded p-1 text-muted-foreground hover:text-destructive"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleAddItem}
                  className="w-full"
                >
                  <PlusIcon className="mr-2 size-3.5" />
                  Add task item
                </Button>
              </div>
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button
                onClick={handleCreateTemplate}
                disabled={isCreating}
              >
                {isCreating && (
                  <Loader2Icon className="mr-2 size-4 animate-spin" />
                )}
                Create template
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </PageHeader>

      {/* Templates: the list on the left, the chosen template on the right */}
      {templates.length === 0 ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<ClipboardListIcon />}
            title="No templates yet"
            description="A template is a set of tasks you use again and again, such as event setup. Use Create template to make the first one."
          />
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:items-start">
          <SectionCard
            title="Task Templates"
            action={
              <ListSearch
                placeholder="Search task templates"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="md:w-[250px] md:flex-none"
              />
            }
            flush
          >
            {shownTemplates.length === 0 ? (
              <EmptyState
                icon={<ClipboardListIcon />}
                title="No template matches"
                description="Check the spelling, or clear the search to see every template."
                className="py-10"
              />
            ) : (
              shownTemplates.map((template) => {
                const items = (template.items as TemplateItem[]) || [];
                const on = template.id === chosen?.id;
                return (
                  <ListRow
                    key={template.id}
                    onClick={() => choose(template.id)}
                    aria-label={`Show ${template.name}`}
                    lead={
                      <IconTile tone="pink">
                        <FileTextIcon />
                      </IconTile>
                    }
                    title={template.name}
                    sub={template.description || "No description"}
                    end={<Badge variant="grey">{items.length} {items.length === 1 ? "task" : "tasks"}</Badge>}
                    mark="chevron"
                    className={on ? "bg-accent hover:bg-accent" : undefined}
                  />
                );
              })
            )}
          </SectionCard>

          {chosen && (
            <section ref={detailRef} aria-label={`Template: ${chosen.name}`} className={`${LOOK_CARD} min-w-0 scroll-mt-24 p-[15px] sm:p-[22px]`}>
              <h2 className={`break-words ${LOOK_CARD_TITLE}`}>{chosen.name}</h2>
              {chosen.description && (
                <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{chosen.description}</p>
              )}
              <div className="mt-4 rounded-[11px] bg-[#faf5f1] p-4 dark:bg-muted/50">
                <p className="text-[13px] font-[620] text-foreground">
                  {chosenItems.length} {chosenItems.length === 1 ? "task" : "tasks"}
                </p>
                <ul className="mt-2.5 space-y-2">
                  {chosenItems.map((item, i) => (
                    <li key={i} className="flex items-start justify-between gap-3 text-[13px] leading-snug text-muted-foreground">
                      <span className="min-w-0 break-words">{item.title}</span>
                      {item.priority && item.priority !== "MEDIUM" && (
                        <span className="shrink-0 text-[11.5px] font-medium text-foreground/70">
                          {item.priority.charAt(0) + item.priority.slice(1).toLowerCase()}
                        </span>
                      )}
                    </li>
                  ))}
                  {chosenItems.length === 0 && <li className="text-[13px] text-muted-foreground">This template has no tasks.</li>}
                </ul>
              </div>
              <button type="button" className={`${LOOK_BUTTON_MAIN} mt-4`} onClick={() => handleOpenApply(chosen.id)}>
                <PlayIcon className="size-3.5" aria-hidden />
                Apply template
              </button>
            </section>
          )}
        </div>
      )}

      {/* Apply Template Dialog */}
      <Dialog open={applyOpen} onOpenChange={setApplyOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Apply template</DialogTitle>
            <DialogDescription>
              This will create tasks from the template. Optionally link them to
              a booking.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <label className="text-sm font-medium">
                Link to booking (optional)
              </label>
              {isLoadingBookings ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2Icon className="size-3.5 animate-spin" />
                  Loading bookings...
                </div>
              ) : (
                <Select
                  value={selectedBookingId}
                  onValueChange={setSelectedBookingId}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="No booking (standalone tasks)" />
                  </SelectTrigger>
                  <SelectContent>
                    {bookings.map((booking) => (
                      <SelectItem key={booking.id} value={booking.id}>
                        {booking.eventName} ({booking.bookingNumber})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setApplyOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleApplyTemplate} disabled={isApplying}>
              {isApplying && (
                <Loader2Icon className="mr-2 size-4 animate-spin" />
              )}
              Create tasks
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
