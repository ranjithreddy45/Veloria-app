"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  PlusIcon,
  PencilIcon,
  TrashIcon,
  PhoneIcon,
  ShieldAlertIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRememberedState } from "@/hooks/use-remembered-state";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  updateProtocol,
  deleteProtocol,
} from "@/actions/emergency.actions";
import {
  EMERGENCY_TYPE_LABELS,
} from "@/lib/constants";
import { ProtocolFormDialog } from "./protocol-form-dialog";

// ============================================================
// Types
// ============================================================

interface ContactNumber {
  name: string;
  phone: string;
  role: string;
}

interface ProtocolData {
  id: string;
  venueId: string | null;
  name: string;
  type: string;
  procedures: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  contactNumbers: any;
  lastReviewedAt: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count: { incidents: number };
}

interface VenueOption {
  id: string;
  name: string;
}

interface ProtocolListProps {
  protocols: ProtocolData[];
  venues: VenueOption[];
}

// ============================================================
// Emergency Type Colors
// ============================================================

const EMERGENCY_TYPE_TONES: Record<string, "red" | "blue" | "teal" | "gold" | "purple" | "grey"> = {
  FIRE: "red",
  MEDICAL: "blue",
  WEATHER: "teal",
  SECURITY: "gold",
  POWER_OUTAGE: "purple",
  OTHER: "grey",
};

// ============================================================
// ProtocolList Component
// ============================================================

export function ProtocolList({ protocols, venues }: ProtocolListProps) {
  const router = useRouter();
  const [filterVenue, setFilterVenue] = useRememberedState<string>("protocol-list:venue", "all", {
    accept: (v) => v === "all" || venues.some((venue) => venue.id === v),
  });
  const [filterType, setFilterType] = useRememberedState<string>("protocol-list:type", "all", {
    accept: (v) => v === "all" || Object.keys(EMERGENCY_TYPE_LABELS).includes(v),
  });
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingProtocol, setEditingProtocol] = React.useState<ProtocolData | null>(null);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);

  // Filtered protocols
  const filtered = React.useMemo(() => {
    return protocols.filter((p) => {
      if (filterVenue !== "all" && p.venueId !== filterVenue) return false;
      if (filterType !== "all" && p.type !== filterType) return false;
      return true;
    });
  }, [protocols, filterVenue, filterType]);

  function openCreateDialog() {
    setEditingProtocol(null);
    setDialogOpen(true);
  }

  function openEditDialog(protocol: ProtocolData) {
    setEditingProtocol(protocol);
    setDialogOpen(true);
  }

  async function handleToggleActive(protocol: ProtocolData) {
    try {
      const result = await updateProtocol(protocol.id, {
        isActive: !protocol.isActive,
      });
      if (result.success) {
        toast.success(
          protocol.isActive ? "Protocol deactivated" : "Protocol activated"
        );
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to update protocol");
    }
  }

  async function handleDelete() {
    if (!deleteId) return;
    try {
      const result = await deleteProtocol(deleteId);
      if (result.success) {
        toast.success("Protocol deleted successfully");
        setDeleteId(null);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to delete protocol");
    }
  }

  function getVenueName(venueId: string | null) {
    if (!venueId) return "All Venues";
    const venue = venues.find((v) => v.id === venueId);
    return venue?.name ?? "Unknown Venue";
  }

  return (
    <>
      <SectionCard
        title="Emergency protocols"
        description={
          protocols.length > 0
            ? `${filtered.length} of ${protocols.length} shown`
            : undefined
        }
        flush
        action={
          <>
            <Select value={filterVenue} onValueChange={setFilterVenue}>
              <SelectTrigger className="w-[calc(50%-4px)] sm:w-[160px]" aria-label="Venue">
                <SelectValue placeholder="All venues" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All venues</SelectItem>
                {venues.map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filterType} onValueChange={setFilterType}>
              <SelectTrigger className="w-[calc(50%-4px)] sm:w-[150px]" aria-label="Emergency type">
                <SelectValue placeholder="All types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {Object.entries(EMERGENCY_TYPE_LABELS).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button onClick={openCreateDialog} className="max-sm:w-full">
              <PlusIcon className="mr-2 size-4" />
              Add protocol
            </Button>
          </>
        }
      >
        {filtered.length === 0 ? (
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            <EmptyState
              icon={<ShieldAlertIcon />}
              title={protocols.length === 0 ? "No emergency protocols yet" : "No protocols match these filters"}
              description={
                protocols.length === 0
                  ? "Write down what to do, and who to call, for fire, medical, weather, security and power emergencies at each venue."
                  : "Choose All venues and All types to see every protocol."
              }
              action={
                protocols.length === 0 ? (
                  <Button variant="outline" onClick={openCreateDialog}>
                    <PlusIcon className="mr-2 size-4" />
                    Add first protocol
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ul className="border-t border-[color:var(--look-rule,var(--border))]">
            {filtered.map((protocol) => (
              <li
                key={protocol.id}
                className="flex flex-col gap-3 border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 first:border-t-0 sm:px-[22px] md:flex-row md:items-start md:gap-4"
              >
                <div className={cn("flex min-w-0 flex-1 items-start gap-[11px]", !protocol.isActive && "opacity-60")}>
                  <IconTile tone={EMERGENCY_TYPE_TONES[protocol.type] ?? "grey"}>
                    <ShieldAlertIcon />
                  </IconTile>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className={cn(LOOK_ROW_NAME, "min-w-0 break-words")}>{protocol.name}</span>
                        <Badge variant={EMERGENCY_TYPE_TONES[protocol.type] ?? "grey"} className="shrink-0">
                          {EMERGENCY_TYPE_LABELS[protocol.type] ?? protocol.type}
                        </Badge>
                      </div>
                      <p className={LOOK_ROW_SUB}>
                        {getVenueName(protocol.venueId)} &middot; {protocol._count.incidents} incident
                        {protocol._count.incidents !== 1 ? "s" : ""}
                      </p>
                    </div>

                    <p className="line-clamp-2 text-[12.5px] leading-relaxed text-muted-foreground">
                      {protocol.procedures}
                    </p>

                    {/* Contact Numbers Preview */}
                    {Array.isArray(protocol.contactNumbers) &&
                      protocol.contactNumbers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="mr-1 flex items-center gap-1 text-xs font-medium text-muted-foreground">
                            <PhoneIcon className="size-3" />
                            Contacts ({protocol.contactNumbers.length})
                          </span>
                          {(protocol.contactNumbers as ContactNumber[]).slice(0, 3).map((c, i) => (
                            <Badge key={i} variant="grey">
                              {c.name} ({c.role})
                            </Badge>
                          ))}
                          {protocol.contactNumbers.length > 3 && (
                            <Badge variant="grey">
                              +{protocol.contactNumbers.length - 3} more
                            </Badge>
                          )}
                        </div>
                      )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-between gap-3 max-md:pl-[45px]">
                  <label className="flex min-h-10 items-center gap-2">
                    <Switch
                      checked={protocol.isActive}
                      onCheckedChange={() => handleToggleActive(protocol)}
                      aria-label={`${protocol.name} is active`}
                    />
                    <Badge variant={protocol.isActive ? "teal" : "grey"} dot>
                      {protocol.isActive ? "Active" : "Inactive"}
                    </Badge>
                  </label>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="max-sm:h-10"
                      onClick={() => openEditDialog(protocol)}
                    >
                      <PencilIcon className="mr-1 size-3" />
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive max-sm:h-10 max-sm:min-w-10"
                      onClick={() => setDeleteId(protocol.id)}
                      aria-label={`Delete ${protocol.name}`}
                    >
                      <TrashIcon className="size-3" />
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* Protocol Form Dialog */}
      <ProtocolFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        protocol={editingProtocol}
        venues={venues}
      />

      {/* Delete Confirmation */}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete protocol</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this emergency protocol? This action
              cannot be undone. Protocols with linked incidents cannot be deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-red-600 hover:bg-red-700"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
