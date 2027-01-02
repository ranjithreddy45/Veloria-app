"use client";

import * as React from "react";
import Link from "next/link";
import { SearchX, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { Face, ListBody, ListCard, ListFooter, ListSearch, ListToolbar } from "@/components/ui/list-card";
import { useRememberedState } from "@/hooks/use-remembered-state";
import type { CompensationOverviewRow } from "@/actions/hr-compensation.actions";
import { LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { INDIA_TZ } from "@/lib/india-time";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: INDIA_TZ });
}

export function CompensationTable({ rows }: { rows: CompensationOverviewRow[] }) {
  const [q, setQ] = useRememberedState("compensation-table:q", "");

  const filtered = React.useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((r) =>
      r.name.toLowerCase().includes(term) ||
      r.empCode.toLowerCase().includes(term) ||
      (r.designation ?? "").toLowerCase().includes(term) ||
      (r.department ?? "").toLowerCase().includes(term),
    );
  }, [rows, q]);

  return (
    <ListCard>
      <ListToolbar
        end={<span className="text-[12.5px] text-muted-foreground">{filtered.length} of {rows.length} shown</span>}
      >
        <h2 className={`${LOOK_CARD_TITLE} mr-2`}>Salary structures</h2>
        <ListSearch
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name, code, role"
          aria-label="Search employees by name, code, designation or department"
        />
      </ListToolbar>

      <ListBody>
        {filtered.length === 0 ? (
          <EmptyState
            icon={rows.length === 0 ? <Wallet /> : <SearchX />}
            title={rows.length === 0 ? "No active employees yet" : "No employee matches"}
            description={rows.length === 0
              ? "Add people in the Directory. Each one then shows here with their current CTC."
              : "Check the spelling, or clear the search box."}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Designation</TableHead>
                <TableHead className="text-right">Annual CTC</TableHead>
                <TableHead className="text-right">Monthly CTC</TableHead>
                <TableHead className="text-right">Basic %</TableHead>
                <TableHead>Effective</TableHead>
                <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r) => {
                const hasStructure = r.annualCtc != null;
                return (
                  <TableRow key={r.employeeId}>
                    <TableCell>
                      <RowTitle
                        lead={<Face name={r.name} seed={r.empCode} />}
                        sub={<>{r.empCode}{r.department ? ` · ${r.department}` : ""}</>}
                        href={`/people/${r.employeeId}`}
                      >
                        {r.name}
                      </RowTitle>
                    </TableCell>
                    <TableCell>{r.designation ?? "—"}</TableCell>
                    {hasStructure ? (
                      <>
                        <TableCell className="text-right tabular-nums"><b>{inr(r.annualCtc!)}</b></TableCell>
                        <TableCell className="text-right tabular-nums">{inr(r.monthlyCtc!)}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.basicPct}%</TableCell>
                        <TableCell>{r.effectiveFrom ? fmtDate(r.effectiveFrom) : "—"}</TableCell>
                      </>
                    ) : (
                      <>
                        {/* The badge sits under "Annual CTC", where the figure will be; the rest stay in their columns. */}
                        <TableCell className="text-right">
                          <Link href={`/people/${r.employeeId}`} className="inline-flex min-h-10 items-center rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0">
                            <Badge variant="gold" dot>Set salary</Badge>
                          </Link>
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">—</TableCell>
                        <TableCell className="text-right text-muted-foreground">—</TableCell>
                        <TableCell className="text-muted-foreground">—</TableCell>
                      </>
                    )}
                    <TableRowChevron href={`/people/${r.employeeId}`} label={`Open ${r.name}`} />
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </ListBody>
      <ListFooter>
        <span>Open a profile to revise a salary structure. Every revision keeps its full history.</span>
      </ListFooter>
    </ListCard>
  );
}
