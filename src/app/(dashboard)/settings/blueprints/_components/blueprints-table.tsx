"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontalIcon, EyeIcon, TrashIcon, PlusIcon, GitBranchIcon } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  RowTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  deleteBlueprint,
  toggleBlueprint,
  createBlueprint,
} from "@/actions/blueprint.actions";
import { BlueprintForm } from "./blueprint-form";
import { formatDate } from "@/lib/utils";
import type { BlueprintInput } from "@/schemas/blueprint.schema";

// ============================================================
// Blueprint Type
// ============================================================

interface Blueprint {
  id: string;
  name: string;
  entityType: string;
  description: string | null;
  isActive: boolean;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: { id: string; name: string | null; email: string };
  _count: { transitions: number };
}

// ============================================================
// Entity Type Badge Colors
// ============================================================

const ENTITY_TYPE_TONES: Record<string, "purple" | "gold" | "teal"> = {
  LEAD: "purple",
  DEAL: "gold",
  BOOKING: "teal",
};

// ============================================================
// Active Toggle Cell
// ============================================================

function ActiveToggle({ blueprint }: { blueprint: Blueprint }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);

  const handleToggle = async () => {
    setPending(true);
    try {
      const result = await toggleBlueprint(blueprint.id, !blueprint.isActive);
      if (result.success) {
        toast.success(
          !blueprint.isActive
            ? "Blueprint activated. Other blueprints for the same entity type have been deactivated."
            : "Blueprint deactivated"
        );
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to toggle blueprint");
    } finally {
      setPending(false);
    }
  };

  return (
    <Switch
      checked={blueprint.isActive}
      onCheckedChange={handleToggle}
      disabled={pending}
      aria-label={
        blueprint.isActive ? "Deactivate blueprint" : "Activate blueprint"
      }
    />
  );
}

// ============================================================
// Actions Cell
// ============================================================

function ActionsCell({ blueprint }: { blueprint: Blueprint }) {
  const router = useRouter();

  const handleDelete = async () => {
    const result = await deleteBlueprint(blueprint.id);
    if (result.success) {
      toast.success("Blueprint deleted successfully");
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  return (
    <AlertDialog>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs" className="max-sm:size-10">
            <MoreHorizontalIcon className="size-4" />
            <span className="sr-only">Open menu</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/settings/blueprints/${blueprint.id}`}>
              <EyeIcon className="mr-2 size-4" />
              View & edit transitions
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <AlertDialogTrigger asChild>
            <DropdownMenuItem className="text-destructive">
              <TrashIcon className="mr-2 size-4" />
              Delete
            </DropdownMenuItem>
          </AlertDialogTrigger>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete blueprint</AlertDialogTitle>
          <AlertDialogDescription>
            Are you sure you want to delete{" "}
            <span className="font-medium">{blueprint.name}</span>? This action
            cannot be undone. All transitions and transition logs will also be
            deleted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleDelete}
            className="bg-destructive text-white hover:bg-destructive/90"
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ============================================================
// BlueprintsTable Component
// ============================================================

interface BlueprintsTableProps {
  data: Blueprint[];
  /** The "?" beside the page title. */
  help?: React.ReactNode;
}

export function BlueprintsTable({ data, help }: BlueprintsTableProps) {
  const router = useRouter();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [isPending, setIsPending] = React.useState(false);

  const handleCreate = async (input: BlueprintInput) => {
    setIsPending(true);
    try {
      const result = await createBlueprint(input);
      if (result.success) {
        toast.success("Blueprint created successfully");
        setCreateOpen(false);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setIsPending(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Blueprints"
        help={help}
        description="Configure the allowed transitions and required fields for leads, deals and bookings."
      >
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <button type="button" className={LOOK_BUTTON_MAIN}>
              <PlusIcon className="size-4" aria-hidden />
              New blueprint
            </button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create blueprint</DialogTitle>
            </DialogHeader>
            <BlueprintForm
              onSubmit={handleCreate}
              isPending={isPending}
              onCancel={() => setCreateOpen(false)}
            />
          </DialogContent>
        </Dialog>
      </PageHeader>

      <SectionCard
        title="Process blueprints"
        description="Define allowed status transitions and their requirements."
        action={
          data.length > 0 ? (
            <span className="text-[12.5px] tabular-nums text-muted-foreground">
              {data.length} {data.length === 1 ? "blueprint" : "blueprints"}
            </span>
          ) : undefined
        }
        flush
      >
        {data.length === 0 ? (
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            <EmptyState
              icon={<GitBranchIcon />}
              title="No blueprints created yet"
              description="Create your first blueprint to start enforcing process flows."
            />
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-[color:var(--look-rule,var(--border))]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Entity type</TableHead>
                  <TableHead>Transitions</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Active</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="w-[50px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((blueprint) => (
                  <TableRow key={blueprint.id}>
                    <TableCell>
                      <RowTitle
                        href={`/settings/blueprints/${blueprint.id}`}
                        lead={
                          <IconTile tone="purple">
                            <GitBranchIcon />
                          </IconTile>
                        }
                        sub={blueprint.description || undefined}
                        className="[&>span]:max-w-[420px]"
                      >
                        {blueprint.name}
                      </RowTitle>
                    </TableCell>
                    <TableCell>
                      <Badge variant={ENTITY_TYPE_TONES[blueprint.entityType] ?? "grey"}>
                        {blueprint.entityType}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <span className="whitespace-nowrap">
                        {blueprint._count.transitions} transition
                        {blueprint._count.transitions !== 1 ? "s" : ""}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        {blueprint.isPublished ? (
                          <Badge variant="teal" dot>
                            Published
                          </Badge>
                        ) : (
                          <Badge variant="purple" dot>
                            Draft
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <ActiveToggle blueprint={blueprint} />
                    </TableCell>
                    <TableCell>
                      <span className="whitespace-nowrap">
                        {formatDate(blueprint.createdAt)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <ActionsCell blueprint={blueprint} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>
    </>
  );
}
