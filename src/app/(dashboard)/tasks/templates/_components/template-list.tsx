"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  PlusIcon,
  PlayIcon,
  Loader2Icon,
  ClipboardListIcon,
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
        title="Task templates"
        help={help}
        description="Ready-made sets of tasks for work you do again and again."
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

      {/* Templates Grid */}
      {templates.length === 0 ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<ClipboardListIcon />}
            title="No templates yet"
            description="Create a template to quickly generate a set of tasks for common workflows like event setup, vendor coordination, etc."
          />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((template) => {
            const items = (template.items as TemplateItem[]) || [];

            return (
              <div key={template.id} className={`${LOOK_CARD} flex min-w-0 flex-col p-5`}>
                <div className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className={`min-w-0 break-words ${LOOK_CARD_TITLE}`}>{template.name}</h2>
                    <Badge variant="secondary" className="shrink-0">
                      {items.length} tasks
                    </Badge>
                  </div>
                  {template.description && (
                    <p className="mt-1 line-clamp-2 text-[12.5px] text-muted-foreground">
                      {template.description}
                    </p>
                  )}
                </div>
                <div className="flex flex-1 flex-col">
                  {/* Preview items */}
                  <div className="mb-4 flex-1 space-y-1">
                    {items.slice(0, 4).map((item, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-2 text-xs text-muted-foreground"
                      >
                        <div className="size-1.5 shrink-0 rounded-full bg-primary/40" />
                        <span className="truncate">{item.title}</span>
                      </div>
                    ))}
                    {items.length > 4 && (
                      <p className="text-meta text-muted-foreground pl-3.5">
                        +{items.length - 4} more tasks
                      </p>
                    )}
                  </div>

                  <Button
                    size="sm"
                    className="w-full"
                    onClick={() => handleOpenApply(template.id)}
                  >
                    <PlayIcon className="mr-2 size-3.5" />
                    Apply template
                  </Button>
                </div>
              </div>
            );
          })}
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
