"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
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
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          End-of-Day Sales Accountability Scorecard
        </CardTitle>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No active sales executives found. Assign users the SALES_EXEC or
            SALES_HEAD role to track daily accountability.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sales Rep</TableHead>
                <TableHead className="text-right">Assigned Today</TableHead>
                <TableHead className="text-right">Uncontacted (NEW)</TableHead>
                <TableHead className="text-right">Contacted Today</TableHead>
                <TableHead className="text-right">15-Min SLA Breaches</TableHead>
                <TableHead className="text-right">Won Today</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((row) => (
                <TableRow key={row.userId}>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell className="text-right">{row.assignedToday}</TableCell>
                  <TableCell className="text-right">
                    <Badge variant={row.uncontactedNew > 5 ? "destructive" : "secondary"}>
                      {row.uncontactedNew}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">{row.contactedToday}</TableCell>
                  <TableCell className="text-right">
                    {row.slaBreached > 0 ? (
                      <Badge variant="destructive">{row.slaBreached}</Badge>
                    ) : (
                      <Badge variant="outline">0</Badge>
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
      </CardContent>
    </Card>
  );
}
