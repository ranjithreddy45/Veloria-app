"use client";

import { Badge } from "@/components/ui/badge";
import { ClipboardCheckIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
import {
  RowTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DailyAccountabilityRow } from "@/actions/performance.actions";

export function DailyAccountabilityTable({
  data,
}: {
  data: DailyAccountabilityRow[];
}) {
  return (
    <SectionCard
      title="End-of-day sales accountability"
      description="Today, for each salesperson: leads given, not yet called, called, late first calls and wins."
      flush
    >
        {data.length === 0 ? (
          <EmptyState
            icon={<ClipboardCheckIcon />}
            title="No active salespeople"
            description="Give a person the Sales Executive or Sales Head role in Settings, Users, and their day shows here."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Salesperson</TableHead>
                <TableHead className="text-right">Assigned today</TableHead>
                <TableHead className="text-right">Not called (new)</TableHead>
                <TableHead className="text-right">Contacted today</TableHead>
                <TableHead className="text-right">Late past 15 min</TableHead>
                <TableHead className="text-right">Won today</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((row) => (
                <TableRow key={row.userId}>
                  <TableCell>
                    <RowTitle lead={<Face name={row.name} seed={row.userId} />}>{row.name}</RowTitle>
                  </TableCell>
                  <TableCell className="text-right">{row.assignedToday}</TableCell>
                  <TableCell className="text-right">
                    <Badge variant={row.uncontactedNew > 5 ? "red" : "grey"}>
                      {row.uncontactedNew}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">{row.contactedToday}</TableCell>
                  <TableCell className="text-right">
                    {row.slaBreached > 0 ? (
                      <Badge variant="red">{row.slaBreached}</Badge>
                    ) : (
                      <Badge variant="grey">0</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-semibold text-emerald-600">
                    {row.wonToday}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
    </SectionCard>
  );
}
