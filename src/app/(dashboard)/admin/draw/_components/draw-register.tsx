"use client";

import * as React from "react";
import {
  Ticket, Trophy, Loader2, Sparkles, Copy, Check,
  Download, RotateCcw, BellOff, Gift,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListBody, ListCard, ListPager, ListSearch, ListToolbar, listRange, listToolClass } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { StatTile } from "@/components/ui/stat-tile";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { INDIA_TZ } from "@/lib/india-time";

// ---- types (mirror the /api/draw responses) --------------------------------
interface EntryRow {
  id: number;
  entry_code: string;
  guest_name: string;
  phone: string;
  host_name: string;
  event_type: string;
  event_type_label: string;
  event_date: string;
  consent_ts: string;
  opted_out: boolean;
  source: string;
  created_at: string;
}
interface EntriesResponse {
  data: EntryRow[];
  total: number;
  month_count: number;
  page: number;
  per_page: number;
}
interface WinnerEntry {
  entry_code: string;
  guest_name: string;
  phone_masked: string;
  host_name: string;
  event_type_label: string;
  event_date: string;
}
interface Winner {
  draw_month: string;
  pool_size: number;
  drawn_at: string;
  prize_delivered: boolean;
  announced: boolean;
  entry: WinnerEntry | null;
}

const PER_PAGE = 50;

// ---- month helpers ---------------------------------------------------------
/** Current + previous 11 months as "YYYY-MM" keys, newest first. */
function recentMonths(current: string): string[] {
  const [y, m] = current.split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}
/** "2026-08" → "August 2026". */
function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", {
    month: "long", year: "numeric", timeZone: "UTC",
  });
}
function fmtDate(iso: string): string {
  const d = new Date(iso.length <= 10 ? iso + "T00:00:00Z" : iso);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}
function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: INDIA_TZ,
  });
}

const SOURCE_LABEL: Record<string, string> = { qr: "QR", tablet: "Tablet", manual: "Manual" };

export function DrawRegister({ isAdmin, currentMonth }: { isAdmin: boolean; currentMonth: string }) {
  const months = React.useMemo(() => recentMonths(currentMonth), [currentMonth]);

  const [month, setMonth] = React.useState(currentMonth);
  const [q, setQ] = useRememberedState<string>("draw-register:search", "");
  // Seeded from the remembered search, so the first load is already filtered.
  const [debouncedQ, setDebouncedQ] = React.useState(() => q.trim());
  const [page, setPage] = React.useState(1);

  const [resp, setResp] = React.useState<EntriesResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [allTotal, setAllTotal] = React.useState<number | null>(null);
  const [monthTotal, setMonthTotal] = React.useState<number | null>(null);

  const [winner, setWinner] = React.useState<Winner | null>(null);
  const [winnerLoading, setWinnerLoading] = React.useState(true);

  const [drawing, setDrawing] = React.useState(false);
  const [confirmDraw, setConfirmDraw] = React.useState(false);
  const [confirmRedraw, setConfirmRedraw] = React.useState(false);
  const [optOutTarget, setOptOutTarget] = React.useState<EntryRow | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [savingPrize, setSavingPrize] = React.useState(false);
  const [savingAnnounced, setSavingAnnounced] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);

  // Debounce the search box.
  React.useEffect(() => {
    const t = setTimeout(() => { setDebouncedQ(q.trim()); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [q]);

  // Reset to page 1 whenever the month changes.
  React.useEffect(() => { setPage(1); }, [month]);

  // These are plain fetch() calls, so nothing orders them: only the newest
  // request may paint (a remembered search is put back just after the first,
  // unfiltered request has gone out).
  const latestLoad = React.useRef(0);
  const loadEntries = React.useCallback(async () => {
    const request = ++latestLoad.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ month, page: String(page), per_page: String(PER_PAGE) });
      if (debouncedQ) params.set("q", debouncedQ);
      const res = await fetch(`/api/draw/entries?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as EntriesResponse;
      if (request !== latestLoad.current) return;
      setResp(data);
    } catch {
      if (request !== latestLoad.current) return;
      toast.error("Could not load the entry register.");
      setResp((prev) => prev ?? { data: [], total: 0, month_count: 0, page: 1, per_page: PER_PAGE });
    } finally {
      if (request === latestLoad.current) setLoading(false);
    }
  }, [month, page, debouncedQ]);

  // All-time total (stat tile) — one lightweight count, refreshed after opt-out.
  const loadAllTotal = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/draw/entries?per_page=1&page=1`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as EntriesResponse;
      setAllTotal(data.total);
    } catch { /* stat is best-effort */ }
  }, []);

  // Unfiltered count for the selected month — the pool-size hint for the draw.
  const loadMonthTotal = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/draw/entries?month=${month}&per_page=1&page=1`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as EntriesResponse;
      setMonthTotal(data.total);
    } catch { setMonthTotal(null); }
  }, [month]);

  const loadWinner = React.useCallback(async () => {
    setWinnerLoading(true);
    try {
      const res = await fetch(`/api/draw/winner?draw_month=${month}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { winner: Winner | null };
      setWinner(data.winner);
    } catch {
      toast.error("Could not load the winner for this month.");
      setWinner(null);
    } finally {
      setWinnerLoading(false);
    }
  }, [month]);

  React.useEffect(() => { void loadEntries(); }, [loadEntries]);
  React.useEffect(() => { void loadWinner(); void loadMonthTotal(); }, [loadWinner, loadMonthTotal]);
  React.useEffect(() => { void loadAllTotal(); }, [loadAllTotal]);

  // ---- draw ----------------------------------------------------------------
  async function runDraw() {
    setConfirmDraw(false);
    setDrawing(true);
    try {
      const res = await fetch(`/api/draw/winner`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draw_month: month }),
      });
      const data = (await res.json().catch(() => ({}))) as { winner?: Winner; error?: string };
      if (res.status === 201 && data.winner) {
        setWinner(data.winner);
        toast.success(`Winner drawn for ${monthLabel(month)}!`);
      } else if (res.status === 409 && data.winner) {
        setWinner(data.winner);
        toast.info("A winner was already drawn for this month.");
      } else if (res.status === 422) {
        toast.error("No eligible entries this month.");
      } else {
        toast.error(data.error || "Could not run the draw.");
      }
    } catch {
      toast.error("Could not run the draw. Please try again.");
    } finally {
      setDrawing(false);
    }
  }

  async function togglePrize(next: boolean) {
    setSavingPrize(true);
    try {
      const res = await fetch(`/api/draw/winner`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draw_month: month, prize_delivered: next }),
      });
      const data = (await res.json().catch(() => ({}))) as { winner?: Winner; error?: string };
      if (res.ok && data.winner) {
        setWinner(data.winner);
        toast.success(next ? "Marked prize as delivered." : "Marked prize as not delivered.");
      } else {
        toast.error(data.error || "Could not update the winner.");
      }
    } catch {
      toast.error("Could not update the winner.");
    } finally {
      setSavingPrize(false);
    }
  }

  async function toggleAnnounced(next: boolean) {
    setSavingAnnounced(true);
    try {
      const res = await fetch(`/api/draw/winner`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draw_month: month, announced: next }),
      });
      const data = (await res.json().catch(() => ({}))) as { winner?: Winner; error?: string };
      if (res.ok && data.winner) {
        setWinner(data.winner);
        toast.success(next ? "Marked as announced." : "Marked as not announced.");
      } else {
        toast.error(data.error || "Could not update the winner.");
      }
    } catch {
      toast.error("Could not update the winner.");
    } finally {
      setSavingAnnounced(false);
    }
  }

  async function reDraw() {
    setConfirmRedraw(false);
    try {
      const res = await fetch(`/api/draw/winner?draw_month=${month}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setWinner(null);
        toast.success("Winner cleared — you can draw again.");
      } else {
        toast.error(data.error || "Could not re-draw.");
      }
    } catch {
      toast.error("Could not re-draw. Please try again.");
    }
  }

  async function confirmOptOut() {
    const target = optOutTarget;
    setOptOutTarget(null);
    if (!target) return;
    try {
      const res = await fetch(`/api/draw/opt-out`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: target.phone }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; updated?: number; error?: string };
      if (res.ok && data.ok) {
        toast.success(`Opted out — ${data.updated ?? 0} ${(data.updated ?? 0) === 1 ? "entry" : "entries"} updated.`);
        void loadEntries();
        void loadAllTotal();
      } else {
        toast.error(data.error || "Could not opt this guest out.");
      }
    } catch {
      toast.error("Could not opt this guest out.");
    }
  }

  function exportCsv() {
    setExporting(true);
    try {
      // The endpoint returns a Content-Disposition attachment — let the browser handle it.
      window.location.href = `/api/draw/export?month=${month}`;
      toast.success(`Exporting entries for ${monthLabel(month)}…`);
    } finally {
      // Brief guard so the button doesn't look stuck; the download is a navigation.
      setTimeout(() => setExporting(false), 1500);
    }
  }

  async function copyAnnouncement() {
    if (!winner?.entry) return;
    const text = `Congratulations ${winner.entry.guest_name}! Winner of the Veloria Grand Guest Draw for ${monthLabel(month)}.`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("Announcement copied to clipboard.");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy — please copy the text manually.");
    }
  }

  const rows = resp?.data ?? [];
  const total = resp?.total ?? 0;
  const monthCount = resp?.month_count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PER_PAGE));

  const winnerStatus = winnerLoading
    ? "…"
    : !winner
      ? "Not drawn"
      : winner.prize_delivered
        ? "Prize delivered"
        : "Drawn";

  return (
    <div className="space-y-5">
      {/* The three numbers, joined into one strip */}
      <MetricStrip>
        <StatTile label="Total entries" value={allTotal ?? 0} sub="All-time draw entries" />
        <StatTile label="This month" value={monthCount} sub={`Entries in ${monthLabel(currentMonth)}`} />
        <StatTile
          label={`${monthLabel(month)} winner`}
          value={winnerStatus}
          sub={winner?.entry ? winner.entry.guest_name : "Draw not run yet"}
        />
      </MetricStrip>

      {/* Winner card */}
      {winner?.entry && (
        <div className="relative overflow-hidden rounded-[13px] border border-amber-500/30 bg-card bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-transparent p-[15px] sm:rounded-[15px] sm:p-[22px]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-300">
                <Sparkles className="size-4" />
                <span className="text-xs font-semibold">
                  Winner · {monthLabel(month)}
                </span>
              </div>
              <p className="font-serif text-[30px] font-[540] leading-tight tracking-[-0.03em] text-foreground">{winner.entry.guest_name}</p>
              <p className="font-mono text-sm text-muted-foreground">
                {winner.entry.entry_code} · {winner.entry.phone_masked}
              </p>
              <p className="text-sm text-muted-foreground">
                Host: <span className="text-foreground">{winner.entry.host_name}</span> ·{" "}
                {winner.entry.event_type_label} · {fmtDate(winner.entry.event_date)}
              </p>
              <p className="text-meta text-muted-foreground">
                Drawn from a pool of {winner.pool_size} · {fmtDateTime(winner.drawn_at)}
              </p>
            </div>
            <div className="flex flex-col items-stretch gap-2">
              <Button variant="outline" size="sm" onClick={copyAnnouncement}>
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                {copied ? "Copied" : "Copy announcement"}
              </Button>
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-card/60 px-3 py-2">
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <Gift className="size-3.5" /> Prize delivered
                </span>
                <Switch
                  checked={winner.prize_delivered}
                  disabled={savingPrize}
                  onCheckedChange={togglePrize}
                  aria-label="Mark prize delivered"
                />
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-card/60 px-3 py-2">
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <Sparkles className="size-3.5" /> Announced
                </span>
                <Switch
                  checked={winner.announced}
                  disabled={savingAnnounced}
                  onCheckedChange={toggleAnnounced}
                  aria-label="Mark announced"
                />
              </div>
              {isAdmin && (
                <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setConfirmRedraw(true)}>
                  <RotateCcw className="size-4" /> Re-draw
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* One list card: month, search and actions, then the entries, then the pager */}
      <ListCard>
        <ListToolbar
          end={
            <>
              {isAdmin && (
                <button type="button" className={listToolClass()} onClick={exportCsv} disabled={exporting}>
                  {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                  Export CSV
                </button>
              )}
              {!winner && (
                <button
                  type="button"
                  className={`${LOOK_BUTTON_MAIN} md:h-[38px]`}
                  onClick={() => setConfirmDraw(true)}
                  disabled={drawing}
                >
                  {drawing ? <Loader2 className="size-4 animate-spin" /> : <Trophy className="size-4" />}
                  Draw winner
                </button>
              )}
            </>
          }
        >
          <ListSearch
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, phone or host"
            className="md:max-w-[320px]"
          />
          <div className="w-full sm:w-48">
            <Select value={month} onValueChange={setMonth}>
              <SelectTrigger aria-label="Month" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {months.map((mk) => (
                  <SelectItem key={mk} value={mk}>{monthLabel(mk)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {loading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        </ListToolbar>

        {/* Entry table */}
        <ListBody className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Guest</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Host / event</TableHead>
              <TableHead>Event date</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Entered</TableHead>
              {isAdmin && <TableHead className="text-right">Actions</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && !loading ? (
              <TableRow>
                <TableCell colSpan={isAdmin ? 7 : 6}>
                  <EmptyState
                    icon={<Ticket />}
                    title={debouncedQ ? "No entries match your search" : `No entries for ${monthLabel(month)} yet`}
                    description={
                      debouncedQ
                        ? "Check the spelling, or clear the search to see the whole month."
                        : "Guests join the draw by scanning the QR code at the venue. Their entries show here."
                    }
                    className="py-10"
                  />
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => (
                <TableRow key={r.id} className={r.opted_out ? "opacity-60" : undefined}>
                  <TableCell>
                    <RowTitle lead={<Face name={r.guest_name} />} sub={<span className="font-mono">{r.entry_code}</span>}>
                      <span className="flex items-center gap-2">
                        {r.guest_name}
                        {r.opted_out && <Badge variant="red">Opted out</Badge>}
                      </span>
                    </RowTitle>
                  </TableCell>
                  <TableCell className="font-mono tabular-nums">{r.phone}</TableCell>
                  <TableCell>
                    <div>{r.host_name}</div>
                    <div className="mt-[3px] text-[12px] text-muted-foreground">{r.event_type_label}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{fmtDate(r.event_date)}</TableCell>
                  <TableCell>
                    <Badge variant="grey">{SOURCE_LABEL[r.source] ?? r.source}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-detail text-muted-foreground">{fmtDateTime(r.created_at)}</TableCell>
                  {isAdmin && (
                    <TableCell className="text-right">
                      {!r.opted_out && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => setOptOutTarget(r)}
                        >
                          <BellOff className="size-3.5" /> Opt out
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        </ListBody>

        <ListPager
          label="Pages of entries"
          summary={total > 0 ? `${listRange(page, PER_PAGE, total)} entries` : "No entries"}
          page={page}
          pageCount={totalPages}
          onPage={setPage}
          pending={loading}
        />
      </ListCard>

      {/* Draw confirm — states the pool size */}
      <AlertDialog open={confirmDraw} onOpenChange={setConfirmDraw}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Draw the {monthLabel(month)} winner?</AlertDialogTitle>
            <AlertDialogDescription>
              {monthTotal === null
                ? "This will pick one winner at random from the eligible entries this month."
                : `This will pick one winner at random from ${monthTotal} ${monthTotal === 1 ? "entry" : "entries"} for ${monthLabel(month)} (opted-out entries are excluded). This cannot be undone without an admin re-draw.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={runDraw}>Draw winner</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Re-draw confirm (admin) */}
      <AlertDialog open={confirmRedraw} onOpenChange={setConfirmRedraw}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Re-draw the {monthLabel(month)} winner?</AlertDialogTitle>
            <AlertDialogDescription>
              This clears the current winner for {monthLabel(month)} and lets you draw again. The action is logged for audit.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={reDraw} className="bg-destructive text-white hover:bg-destructive/90">
              Clear &amp; re-draw
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Opt-out confirm (admin) */}
      <AlertDialog open={!!optOutTarget} onOpenChange={(o) => !o && setOptOutTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Opt this guest out?</AlertDialogTitle>
            <AlertDialogDescription>
              {optOutTarget && (
                <>
                  This marks all draw entries for <span className="font-medium text-foreground">{optOutTarget.guest_name}</span>{" "}
                  ({optOutTarget.phone}) as opted-out. They will be excluded from all future draws. Use this when a guest replies “stop”.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmOptOut} className="bg-destructive text-white hover:bg-destructive/90">
              Opt out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
