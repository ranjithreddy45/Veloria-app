"use client";

// ============================================================
// Finance — Tax & Compliance workspace (client). FY picker + StatTiles +
// GSTR-3B / GSTR-1 / TDS tabs. Pure presentation; every figure is derived
// server-side from the posted ledger and the Invoice table.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { Receipt, ArrowDownToLine, Wallet, Landmark, FileText, Scale } from "lucide-react";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { ListCard, ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { LOOK_CARD_TITLE, LOOK_LABEL } from "@/lib/ui/workspace-look";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { formatINR } from "@/lib/utils";
import type { TaxSummary } from "@/actions/finance-tax.actions";

const STATUS_HUE: Record<string, "emerald" | "amber" | "blue" | "rose" | "slate"> = {
  PAID: "emerald",
  PARTIALLY_PAID: "amber",
  SENT: "blue",
  OVERDUE: "rose",
};

function SummaryRow({ label, value, hint, strong, tone }: { label: string; value: number; hint?: string; strong?: boolean; tone?: "emerald" | "rose" }) {
  return (
    <TableRow className={strong ? "border-t-2 font-semibold" : undefined}>
      <TableCell className="text-sm">
        {label}
        {hint && <span className="ml-2 text-meta text-muted-foreground">{hint}</span>}
      </TableCell>
      <TableCell className={`text-right numeric ${tone === "emerald" ? "text-success" : tone === "rose" ? "text-destructive" : ""}`}>
        {formatINR(value)}
      </TableCell>
    </TableRow>
  );
}

export function TaxWorkspace({ summary, fiscalYears }: { summary: TaxSummary; fiscalYears: string[] }) {
  const router = useRouter();
  const { gstr3b, tds, gstr1, fy } = summary;
  const netLabel = gstr3b.netPayable >= 0 ? "Net GST payable" : "Net ITC carried forward";

  return (
    <div className="space-y-6">
      {/* Label + a 144px select + the "derived live from the ledger" note runs
        * well past 375px, so this row wraps on a phone. */}
      <div className="flex flex-wrap items-center gap-2">
        <span className={LOOK_LABEL}>Financial year</span>
        <Select value={fy} onValueChange={(v) => router.push(`/finance/tax?fy=${v}`)}>
          <SelectTrigger aria-label="Financial year" className="h-10 w-36 rounded-[10px] bg-card"><SelectValue /></SelectTrigger>
          <SelectContent>{fiscalYears.map((y) => <SelectItem key={y} value={y}>FY {y}</SelectItem>)}</SelectContent>
        </Select>
        <span className="text-[12.5px] text-muted-foreground">Figures are derived live from the posted ledger.</span>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Output GST" accent="amber" icon={<Receipt className="size-4" />} value={formatINR(gstr3b.outputGst)} sub="Liability · GST collected" />
        <StatTile label="Input tax credit" accent="emerald" icon={<ArrowDownToLine className="size-4" />} value={formatINR(gstr3b.inputCredit)} sub="ITC available" />
        <StatTile label={netLabel} accent="rose" icon={<Wallet className="size-4" />} value={formatINR(Math.abs(gstr3b.netPayable))} sub="Output − Input" />
        <StatTile label="TDS payable" accent="gold" icon={<Landmark className="size-4" />} value={formatINR(tds.payable)} sub="Deducted, to remit" />
      </div>

      {/* One list card: the three returns are its tabs. */}
      <Tabs defaultValue="gstr3b" className="gap-0">
       <ListCard>
        <ListTabsList aria-label="Return">
          <ListTabsTrigger value="gstr3b" icon={<Scale className="size-4" />}>GSTR-3B</ListTabsTrigger>
          <ListTabsTrigger value="gstr1" icon={<FileText className="size-4" />} count={gstr1.totals.count}>GSTR-1</ListTabsTrigger>
          <ListTabsTrigger value="tds" icon={<Landmark className="size-4" />}>TDS</ListTabsTrigger>
        </ListTabsList>

        {/* GSTR-3B — net GST summary */}
        <TabsContent value="gstr3b">
          <div className="py-3 md:px-5"><h3 className={LOOK_CARD_TITLE}>GSTR-3B summary · FY {fy}</h3></div>
            <div className="min-w-0 border-t border-border md:overflow-hidden md:rounded-b-[16px]">
              <Table className="sm:[&_td]:px-5 sm:[&_th]:px-5">
                <TableHeader>
                  <TableRow><TableHead>Particulars</TableHead><TableHead className="text-right">Amount</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  <SummaryRow label="Output GST (tax collected on outward supplies)" hint="Cr · acct 2100" value={gstr3b.outputGst} />
                  <SummaryRow label="Input Tax Credit (GST on inward supplies)" hint="Dr · acct 1200" value={gstr3b.inputCredit} />
                  <SummaryRow label={netLabel} hint="Output − Input" value={Math.abs(gstr3b.netPayable)} strong tone={gstr3b.netPayable >= 0 ? "rose" : "emerald"} />
                </TableBody>
              </Table>
            </div>
        </TabsContent>

        {/* GSTR-1 — invoice-wise outward supplies */}
        <TabsContent value="gstr1">
          <div className="py-3 md:px-5"><h3 className={LOOK_CARD_TITLE}>Outward supplies (B2B/B2C) · FY {fy}</h3></div>
            <div className="min-w-0 border-t border-border md:overflow-hidden md:rounded-b-[16px]">
              {gstr1.invoices.length === 0 ? (
                <EmptyState icon={<FileText className="size-5" />} title="No outward supplies" description="No SENT or PAID invoices in this financial year. GSTR-1 is built from issued invoices." />
              ) : (
                <>
                {/* Seven columns (five of them rupee figures) can't fit 375px
                  * and GST amounts must not be truncated, so the scroll stays —
                  * but it's announced, and cell padding tightens on phones. */}
                <p className="py-2 text-[12px] text-muted-foreground sm:hidden">
                  Swipe the table sideways to reach CGST, SGST, IGST and Total.
                </p>
                <Table className="[&_td]:px-2.5 [&_th]:px-2.5 sm:[&_td]:px-5 sm:[&_th]:px-5">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead>GSTIN / Place</TableHead>
                      <TableHead className="text-right">Taxable</TableHead>
                      <TableHead className="text-right">CGST</TableHead>
                      <TableHead className="text-right">SGST</TableHead>
                      <TableHead className="text-right">IGST</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {gstr1.invoices.map((inv) => (
                      <TableRow key={inv.id}>
                        <TableCell className="text-sm">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{inv.invoiceNumber}</span>
                            <StatusPill label={inv.status.replace(/_/g, " ")} hue={STATUS_HUE[inv.status] ?? "slate"} size="sm" />
                          </div>
                          <span className="text-meta text-muted-foreground">{new Date(inv.issueDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</span>
                        </TableCell>
                        <TableCell className="text-sm">
                          <div className="numeric">{inv.gstin ?? <span className="text-muted-foreground">Unregistered</span>}</div>
                          <span className="text-meta text-muted-foreground">{inv.placeOfSupply ?? "—"}</span>
                        </TableCell>
                        <TableCell className="text-right numeric">{formatINR(inv.taxable)}</TableCell>
                        <TableCell className="text-right numeric">{inv.cgst ? formatINR(inv.cgst) : "—"}</TableCell>
                        <TableCell className="text-right numeric">{inv.sgst ? formatINR(inv.sgst) : "—"}</TableCell>
                        <TableCell className="text-right numeric">{inv.igst ? formatINR(inv.igst) : "—"}</TableCell>
                        <TableCell className="text-right numeric font-medium">{formatINR(inv.total)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="border-t-2 font-semibold">
                      <TableCell colSpan={2}>Total · {gstr1.totals.count} invoice{gstr1.totals.count === 1 ? "" : "s"}</TableCell>
                      <TableCell className="text-right numeric">{formatINR(gstr1.totals.taxable)}</TableCell>
                      <TableCell className="text-right numeric">{formatINR(gstr1.totals.cgst)}</TableCell>
                      <TableCell className="text-right numeric">{formatINR(gstr1.totals.sgst)}</TableCell>
                      <TableCell className="text-right numeric">{formatINR(gstr1.totals.igst)}</TableCell>
                      <TableCell className="text-right numeric">{formatINR(gstr1.totals.total)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
                </>
              )}
            </div>
        </TabsContent>

        {/* TDS — payable / receivable */}
        <TabsContent value="tds">
          <div className="py-3 md:px-5"><h3 className={LOOK_CARD_TITLE}>TDS position · FY {fy}</h3></div>
            <div className="min-w-0 border-t border-border md:overflow-hidden md:rounded-b-[16px]">
              {tds.payable === 0 && tds.receivable === 0 ? (
                <EmptyState icon={<Landmark className="size-5" />} title="No TDS activity" description="No TDS has been deducted or accrued in this financial year." />
              ) : (
                <Table className="sm:[&_td]:px-5 sm:[&_th]:px-5">
                  <TableHeader>
                    <TableRow><TableHead>Particulars</TableHead><TableHead className="text-right">Amount</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    <SummaryRow label="TDS payable (deducted from vendors, to remit)" hint="Cr · acct 2110" value={tds.payable} />
                    <SummaryRow label="TDS receivable (deducted by customers on us)" hint="Dr · acct 1210" value={tds.receivable} />
                  </TableBody>
                </Table>
              )}
            </div>
        </TabsContent>
       </ListCard>
      </Tabs>
    </div>
  );
}
