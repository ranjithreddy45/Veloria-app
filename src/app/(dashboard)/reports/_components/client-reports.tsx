"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { Loader2, Users } from "lucide-react";
import { chartFill, ReportFigure, ReportStatus, REPORT_TONE_TEXT, statusWords } from "./report-figure";
import {
  getVIPClientReport,
  getClientTypeReport,
  getClientLedger,
  type DateRange,
  type VIPClientData,
  type ClientTypeReportData,
  type ClientLedgerData,
} from "@/actions/report.actions";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import {
  ChartContainer,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { ReportExportButton } from "./report-export-button";

// ============================================================
// Helpers
// ============================================================

function formatINR(value: number): string {
  if (value >= 10000000) return `\u20B9${(value / 10000000).toFixed(1)}Cr`;
  if (value >= 100000) return `\u20B9${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `\u20B9${(value / 1000).toFixed(0)}K`;
  return `\u20B9${value.toLocaleString("en-IN")}`;
}

// ============================================================
// Component
// ============================================================

interface ClientReportsProps {
  range: DateRange;
}

export function ClientReports({ range }: ClientReportsProps) {
  const [vipData, setVipData] = React.useState<VIPClientData | null>(null);
  const [typeData, setTypeData] = React.useState<ClientTypeReportData | null>(null);
  const [ledgerData, setLedgerData] = React.useState<ClientLedgerData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [contactId, setContactId] = React.useState("");
  const [ledgerLoading, setLedgerLoading] = React.useState(false);
  const [ledgerError, setLedgerError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setLoading(true);
    Promise.all([
      getVIPClientReport(),
      getClientTypeReport(range),
    ]).then(([vipRes, typeRes]) => {
      if (vipRes.success) setVipData(vipRes.data);
      if (typeRes.success) setTypeData(typeRes.data);
      setLoading(false);
    });
  }, [range]);

  const handleLoadLedger = () => {
    if (!contactId.trim()) return;
    setLedgerLoading(true);
    setLedgerError(null);
    setLedgerData(null);
    getClientLedger(contactId.trim()).then((res) => {
      if (res.success) {
        setLedgerData(res.data);
      } else {
        setLedgerError(res.error ?? "Failed to load ledger");
      }
      setLedgerLoading(false);
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="mr-2 size-5 animate-spin" /> Loading client data...
      </div>
    );
  }

  const typeConfig: ChartConfig = typeData
    ? typeData.types.reduce((acc, item) => {
        acc[item.type] = { label: item.type, color: chartFill(item.fill) };
        return acc;
      }, {} as ChartConfig)
    : {};

  return (
    <div className="space-y-6">
      {/* Card 1: VIP Clients Table */}
      {vipData && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle>VIP clients</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">Gold &amp; Platinum loyalty tier clients</p>
              </div>
              <ReportExportButton
                data={vipData.clients as unknown as Record<string, unknown>[]}
                columns={[
                  { key: "name", label: "Client Name" },
                  { key: "email", label: "Email" },
                  { key: "tier", label: "Tier" },
                  { key: "points", label: "Points" },
                  { key: "totalSpend", label: "Total Spend" },
                  { key: "bookingCount", label: "Bookings" },
                ]}
                filename="vip-clients"
              />
            </div>
          </CardHeader>
          <CardContent className="pb-4">
            {/* VIP Clients – Top Spenders Bar Chart */}
            {vipData.clients.length > 0 && (
              <div className="mb-6">
                <p className="mb-2 text-xs font-medium text-muted-foreground">Top VIP Clients by Total Spend</p>
                <ChartContainer
                  config={{ totalSpend: { label: "Total Spend", color: "#bf718c" } }}
                  className="h-[220px] w-full"
                >
                  <BarChart
                    data={[...vipData.clients]
                      .sort((a, b) => b.totalSpend - a.totalSpend)
                      .slice(0, 8)
                      .map((c) => ({
                        name: c.name.length > 16 ? c.name.slice(0, 16) + "…" : c.name,
                        totalSpend: c.totalSpend,
                        tier: c.tier,
                      }))}
                    layout="vertical"
                    margin={{ top: 0, right: 10, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--look-rule, #ece8e6)" />
                    <XAxis type="number" tickFormatter={(v) => formatINR(v)} fontSize={12} />
                    <YAxis type="category" dataKey="name" width={120} fontSize={11} />
                    <Tooltip content={<ChartTooltipContent formatter={(v) => formatINR(Number(v))} />} />
                    <Bar dataKey="totalSpend" radius={[0, 4, 4, 0]}>
                      {[...vipData.clients]
                        .sort((a, b) => b.totalSpend - a.totalSpend)
                        .slice(0, 8)
                        .map((c, i) => (
                          <Cell
                            key={i}
                            fill={c.tier === "PLATINUM" ? "#bf718c" : "#d99225"}
                          />
                        ))}
                    </Bar>
                  </BarChart>
                </ChartContainer>
                <div className="mt-2 flex items-center justify-center gap-6">
                  <div className="flex items-center gap-2">
                    <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: "#bf718c" }} />
                    <span className="text-xs text-muted-foreground">Platinum</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: "#d99225" }} />
                    <span className="text-xs text-muted-foreground">Gold</span>
                  </div>
                </div>
              </div>
            )}

            {vipData.clients.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left">
                      <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Client name</th>
                      <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Email</th>
                      <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Tier</th>
                      <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Points</th>
                      <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Total spend</th>
                      <th className="pb-2 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Bookings</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vipData.clients.map((client) => (
                      <tr key={client.contactId} className="border-b border-border">
                        <td className="py-2.5 pr-4 font-medium">{client.name}</td>
                        <td className="py-2.5 pr-4 text-muted-foreground">{client.email}</td>
                        <td className="py-2.5 pr-4">
                          <Badge variant={client.tier === "PLATINUM" ? "pink" : "gold"}>{statusWords(client.tier)}</Badge>
                        </td>
                        <td className="py-2.5 pr-4 text-right">{client.points.toLocaleString()}</td>
                        <td className="py-2.5 pr-4 text-right">{formatINR(client.totalSpend)}</td>
                        <td className="py-2.5 text-right">{client.bookingCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No VIP clients found</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Card 2: Client Type Breakdown Pie Chart */}
      {typeData && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Client type breakdown</CardTitle>
            <p className="text-xs text-muted-foreground">Deals closed in this period, individual and corporate clients</p>
          </CardHeader>
          <CardContent className="pb-4">
            {/* KPI: Clients with a closed deal */}
            <div className="mb-4 flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-lg bg-accent">
                <Users className="size-5 text-primary" />
              </div>
              <div>
                <p className="text-sm font-medium text-muted-foreground">Clients with a closed deal</p>
                <p className="text-xl font-bold">{typeData.totalClients}</p>
              </div>
            </div>

            {typeData.types.length > 0 ? (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                {/* Deals Closed Pie */}
                <div>
                  <p className="mb-2 text-center text-xs font-medium text-muted-foreground">Deals Closed</p>
                  <ChartContainer config={typeConfig} className="mx-auto h-[200px] w-full">
                    <PieChart>
                      <Tooltip content={<ChartTooltipContent hideLabel />} />
                      <Pie
                        data={typeData.types}
                        cx="50%"
                        cy="50%"
                        innerRadius={40}
                        outerRadius={75}
                        paddingAngle={2}
                        dataKey="dealCount"
                        nameKey="type"
                        stroke="var(--card, white)"
                        strokeWidth={2}
                      >
                        {typeData.types.map((entry, i) => (
                          <Cell key={i} fill={chartFill(entry.fill)} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ChartContainer>
                </div>

                {/* Value Pie */}
                <div>
                  <p className="mb-2 text-center text-xs font-medium text-muted-foreground">Value of Deals Closed</p>
                  <ChartContainer config={typeConfig} className="mx-auto h-[200px] w-full">
                    <PieChart>
                      <Tooltip content={<ChartTooltipContent hideLabel formatter={(v) => formatINR(Number(v))} />} />
                      <Pie
                        data={typeData.types}
                        cx="50%"
                        cy="50%"
                        innerRadius={40}
                        outerRadius={75}
                        paddingAngle={2}
                        dataKey="value"
                        nameKey="type"
                        stroke="var(--card, white)"
                        strokeWidth={2}
                      >
                        {typeData.types.map((entry, i) => (
                          <Cell key={i} fill={chartFill(entry.fill)} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ChartContainer>
                </div>
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No deals closed in this period</p>
            )}

            {typeData.types.length > 0 && (
              <div className="mt-4 flex items-center justify-center gap-6">
                {typeData.types.map((item) => (
                  <div key={item.type} className="flex items-center gap-2">
                    <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: chartFill(item.fill) }} />
                    <span className="text-xs text-muted-foreground">{item.type}</span>
                    <span className="text-xs font-medium">{item.dealCount} {item.dealCount === 1 ? "deal" : "deals"}</span>
                    <span className="text-xs text-muted-foreground">({formatINR(item.value)})</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Card 3: Client Ledger Lookup */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Client ledger lookup</CardTitle>
          <p className="text-xs text-muted-foreground">Search and view a client&apos;s financial history</p>
        </CardHeader>
        <CardContent className="pb-4">
          <div className="flex items-end gap-3">
            <div className="flex-1">
              <label htmlFor="contactId" className="mb-1 block text-xs font-medium text-muted-foreground">
                Contact ID
              </label>
              <Input
                id="contactId"
                placeholder="Enter contact ID..."
                value={contactId}
                onChange={(e) => setContactId(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleLoadLedger();
                }}
              />
            </div>
            <Button
              size="sm"
              onClick={handleLoadLedger}
              disabled={ledgerLoading || !contactId.trim()}
            >
              {ledgerLoading ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              ) : null}
              Load Ledger
            </Button>
          </div>

          {ledgerError && (
            <p className={cn("mt-3 text-[13px]", REPORT_TONE_TEXT.owed)}>{ledgerError}</p>
          )}

          {ledgerData && (
            <div className="mt-6 space-y-4">
              {/* Client Info & KPI Badges */}
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-sm font-semibold">
                  {ledgerData.contactName}
                </h3>
                <span className="text-xs text-muted-foreground">{ledgerData.contactEmail}</span>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <ReportFigure label="Total invoiced" value={formatINR(ledgerData.totalInvoiced)} />
                <ReportFigure label="Total paid" value={formatINR(ledgerData.totalPaid)} />
                <ReportFigure
                  label="Balance"
                  value={formatINR(ledgerData.balance)}
                  tone={ledgerData.balance > 0 ? "owed" : undefined}
                />
              </div>

              {/* Ledger Visual Breakdown: Invoice Status + Payment Method */}
              {(ledgerData.invoices.length > 0 || ledgerData.payments.length > 0) && (
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  {/* Invoice Status Pie */}
                  {ledgerData.invoices.length > 0 && (() => {
                    const STATUS_COLORS: Record<string, string> = {
                      PAID: "#4e9083", SENT: "#528ac8",
                      OVERDUE: "#df596e", DRAFT: "#a09499",
                      CANCELLED: "hsl(240, 5%, 80%)", PARTIALLY_PAID: "#d99225",
                    };
                    const statusCounts = ledgerData.invoices.reduce((acc, inv) => {
                      acc[inv.status] = (acc[inv.status] ?? 0) + 1;
                      return acc;
                    }, {} as Record<string, number>);
                    const statusChartData = Object.entries(statusCounts).map(([status, count]) => ({
                      status: status.replace(/_/g, " "),
                      count,
                      fill: STATUS_COLORS[status] ?? "#a09499",
                    }));
                    return (
                      <div>
                        <p className="mb-1 text-xs font-medium text-muted-foreground text-center">Invoice Status</p>
                        <ChartContainer
                          config={statusChartData.reduce((acc, s) => {
                            acc[s.status] = { label: s.status, color: chartFill(s.fill) };
                            return acc;
                          }, {} as ChartConfig)}
                          className="mx-auto h-[180px] w-full"
                        >
                          <PieChart>
                            <Tooltip content={<ChartTooltipContent hideLabel />} />
                            <Pie data={statusChartData} cx="50%" cy="50%" innerRadius={35} outerRadius={65} paddingAngle={2} dataKey="count" nameKey="status" stroke="white" strokeWidth={2}>
                              {statusChartData.map((entry, i) => (
                                <Cell key={i} fill={chartFill(entry.fill)} />
                              ))}
                            </Pie>
                          </PieChart>
                        </ChartContainer>
                        <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
                          {statusChartData.map((s) => (
                            <div key={s.status} className="flex items-center gap-1.5">
                              <div className="size-2 shrink-0 rounded-full" style={{ backgroundColor: chartFill(s.fill) }} />
                              <span className="text-meta text-muted-foreground">{s.status} ({s.count})</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Payment Method Pie */}
                  {ledgerData.payments.length > 0 && (() => {
                    const METHOD_COLORS: Record<string, string> = {
                      UPI: "#bf718c", BANK_TRANSFER: "#528ac8",
                      RAZORPAY: "#4e9083", CASH: "#d99225",
                      CHEQUE: "hsl(340, 82%, 52%)", CREDIT_CARD: "#6aa3d6",
                      DEBIT_CARD: "#c9954b",
                    };
                    const methodTotals = ledgerData.payments.reduce((acc, p) => {
                      acc[p.method] = (acc[p.method] ?? 0) + p.amount;
                      return acc;
                    }, {} as Record<string, number>);
                    const methodChartData = Object.entries(methodTotals).map(([method, amount]) => ({
                      method: method.replace(/_/g, " "),
                      amount,
                      fill: METHOD_COLORS[method] ?? "#a09499",
                    }));
                    return (
                      <div>
                        <p className="mb-1 text-xs font-medium text-muted-foreground text-center">Payment Methods</p>
                        <ChartContainer
                          config={methodChartData.reduce((acc, m) => {
                            acc[m.method] = { label: m.method, color: chartFill(m.fill) };
                            return acc;
                          }, {} as ChartConfig)}
                          className="mx-auto h-[180px] w-full"
                        >
                          <PieChart>
                            <Tooltip content={<ChartTooltipContent hideLabel formatter={(v) => formatINR(Number(v))} />} />
                            <Pie data={methodChartData} cx="50%" cy="50%" innerRadius={35} outerRadius={65} paddingAngle={2} dataKey="amount" nameKey="method" stroke="white" strokeWidth={2}>
                              {methodChartData.map((entry, i) => (
                                <Cell key={i} fill={chartFill(entry.fill)} />
                              ))}
                            </Pie>
                          </PieChart>
                        </ChartContainer>
                        <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
                          {methodChartData.map((m) => (
                            <div key={m.method} className="flex items-center gap-1.5">
                              <div className="size-2 shrink-0 rounded-full" style={{ backgroundColor: chartFill(m.fill) }} />
                              <span className="text-meta text-muted-foreground">{m.method} ({formatINR(m.amount)})</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Invoices Table */}
              <div>
                <h4 className="mb-2 text-xs font-semibold text-muted-foreground">Invoices</h4>
                {ledgerData.invoices.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left">
                          <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Invoice #</th>
                          <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Amount</th>
                          <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Status</th>
                          <th className="pb-2 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledgerData.invoices.map((inv) => (
                          <tr key={inv.id} className="border-b border-border">
                            <td className="py-2 pr-4 font-mono text-xs">{inv.number}</td>
                            <td className="py-2 pr-4 text-right">{formatINR(inv.amount)}</td>
                            <td className="py-2 pr-4">
                              <ReportStatus status={inv.status} />
                            </td>
                            <td className="py-2 text-muted-foreground">{inv.date}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="py-4 text-center text-sm text-muted-foreground">No invoices found</p>
                )}
              </div>

              {/* Payments Table */}
              <div>
                <h4 className="mb-2 text-xs font-semibold text-muted-foreground">Payments</h4>
                {ledgerData.payments.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left">
                          <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Amount</th>
                          <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Method</th>
                          <th className="pb-2 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledgerData.payments.map((p) => (
                          <tr key={p.id} className="border-b border-border">
                            <td className="py-2 pr-4 text-right tabular-nums">
                              <b>{formatINR(p.amount)}</b>
                            </td>
                            <td className="py-2 pr-4">
                              <Badge variant="grey">{p.method.replace(/_/g, " ")}</Badge>
                            </td>
                            <td className="py-2 text-muted-foreground">{p.date}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="py-4 text-center text-sm text-muted-foreground">No payments found</p>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
