"use client";

import React, { useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  GripVertical,
  Calendar,
} from "lucide-react";
import { Face } from "@/components/ui/list-card";
import { cn } from "@/lib/utils";
import { DealDetailSheet } from "./deal-detail-sheet";
import type { DealItem } from "./pipeline-board";

// ============================================================
// Indian Currency Formatting
// ============================================================

function formatIndianCurrency(value: number): string {
  if (value >= 10000000) return `₹${(value / 10000000).toFixed(2)} Cr`;
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)} L`;
  if (value >= 1000) return `₹${(value / 1000).toFixed(0)} K`;
  return `₹${value.toLocaleString("en-IN")}`;
}

function formatDate(date: Date | string | null): string {
  if (!date) return "";
  // India's day, fixed: an event date is saved at India midnight, which is the evening before in UTC, so a
  // server on UTC drew the day before and the browser then changed it.
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(date));
}

function probabilityColor(pct: number): string {
  if (pct >= 70) return "bg-emerald-500";
  if (pct >= 40) return "bg-amber-500";
  return "bg-rose-500";
}

// ============================================================
// Props
// ============================================================

interface DealCardProps {
  deal: DealItem;
  isOverlay?: boolean;
  onDealUpdated?: () => void;
  onDealDeleted?: () => void;
}

// ============================================================
// Component
// ============================================================

export function DealCard({
  deal,
  isOverlay = false,
  onDealUpdated,
  onDealDeleted,
}: DealCardProps) {
  const [sheetOpen, setSheetOpen] = useState(false);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: deal.id,
    data: {
      type: "deal",
      stageId: deal.stageId,
      deal,
    },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const contactName = deal.contact
    ? `${deal.contact.firstName} ${deal.contact.lastName}`
    : "No contact";

  const prob = deal.probability ?? 0;

  return (
    <>
      <div
        ref={setNodeRef}
        style={style}
        className={cn(
          // The design's card: a small line, the name, the money, then a foot row after a hairline.
          "group cursor-pointer rounded-[11px] border border-[#e5e0e0] bg-card shadow-[0_2px_2px_#21061905] transition-[border-color,box-shadow] duration-150 dark:border-border",
          "hover:border-[#bb879b] hover:shadow-[0_3px_9px_#381a2610] dark:hover:border-primary/50",
          isDragging && "opacity-40",
          isOverlay && "shadow-lg ring-1 ring-primary/40"
        )}
        role="button"
        tabIndex={0}
        aria-label={`Open ${deal.title}`}
        onClick={() => setSheetOpen(true)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setSheetOpen(true);
          }
        }}
      >
        <div className="flex flex-col gap-1.5 p-3 sm:p-[14px]">
          {/* The occasion, with the drag handle at the end of the line */}
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11.5px] font-[560] text-primary">
              {deal.lead?.eventType || "Deal"}
            </span>
            <button
              type="button"
              aria-label={`Move ${deal.title}`}
              className="-mr-1.5 -mt-1 grid size-7 shrink-0 cursor-grab touch-none place-items-center rounded-md text-muted-foreground/50 outline-none transition-colors hover:bg-muted hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
              {...attributes}
              {...listeners}
              onClick={(e) => e.stopPropagation()}
            >
              <GripVertical className="size-3.5" />
            </button>
          </div>

          <h4 className="line-clamp-2 text-[14px] font-[650] leading-snug tracking-[-0.015em] text-foreground">
            {deal.title}
          </h4>

          {/* Who it is for, and the event day when the lead has one */}
          <p className="truncate text-[12px] text-muted-foreground">
            {contactName}
            {deal.lead?.eventDate ? ` · ${formatDate(deal.lead.eventDate)}` : ""}
          </p>

          {/* The money, and how likely it is to close */}
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[14px] font-[680] tabular-nums tracking-[-0.01em] text-foreground">
              {formatIndianCurrency(Number(deal.value))}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] tabular-nums text-muted-foreground" title="Chance of closing">
              <span className={cn("size-1.5 rounded-full", probabilityColor(prob))} aria-hidden />
              {prob}% likely
            </span>
          </div>

          {/* Foot: the owner, and the day it should close */}
          <div className="mt-1 flex min-h-[26px] items-center justify-between gap-2 border-t border-[color:var(--look-rule,var(--border))] pt-2.5 text-[12px] text-muted-foreground">
            <span className="flex min-w-0 items-center gap-2">
              {deal.assignedTo ? (
                <>
                  <Face name={deal.assignedTo.name ?? deal.assignedTo.email} seed={deal.assignedTo.id} className="size-[22px] text-[9px]" />
                  <span className="truncate">{deal.assignedTo.name ?? deal.assignedTo.email}</span>
                </>
              ) : (
                <span>No owner</span>
              )}
            </span>
            {deal.expectedCloseDate && (
              <span className="inline-flex shrink-0 items-center gap-1 tabular-nums" title="Expected close date">
                <Calendar className="size-3" aria-hidden />
                {formatDate(deal.expectedCloseDate)}
              </span>
            )}
          </div>
        </div>
      </div>

      {!isOverlay && (
        <DealDetailSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          deal={deal}
          onDealUpdated={onDealUpdated}
          onDealDeleted={onDealDeleted}
        />
      )}
    </>
  );
}
