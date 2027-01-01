"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Loader2, Sparkles, Scale, BookOpen, ListTree, RotateCcw, ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { ListBody, ListCard, ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { LOOK_BUTTON_MAIN, LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { StatusPill } from "@/components/shared/status-pill";
import { formatINR, formatDate } from "@/lib/utils";
import { seedFinance, reverseEntry } from "@/actions/finance.actions";

interface Account { id: string; code: string; name: string; type: string }
interface TBRow { code: string; name: string; type: string; debit: number; credit: number }
interface JournalLineV { account: string; debit: number; credit: number; narration: string | null }
interface Entry { id: string; entryNo: string; date: string; narration: string | null; status: string; sourceModule: string; total: number; lines: JournalLineV[] }

export function FinanceWorkspace({
  seeded, period, accounts, entries, trialBalance, canAdmin,
}: {
  seeded: boolean; period: { fy: string; period: number; status: string } | null;
  accounts: Account[]; entries: Entry[];
  trialBalance: { rows: TBRow[]; totalDebit: number; totalCredit: number; balanced: boolean };
  canAdmin: boolean;
}) {
  if (!seeded) {
    return canAdmin ? <SetupPanel /> : (
      <div className={`${LOOK_CARD} p-10 text-center text-[13.5px] text-muted-foreground`}>Finance hasn’t been set up yet. Ask an admin to initialise the chart of accounts.</div>
    );
  }

  return (
    /* One list card: the three ledgers are its tabs, and the open period sits
       at the right end of the tab row. "New journal entry" is the page's main
       action, in the heading (finance/page.tsx, new-journal-dialog.tsx). */
    <Tabs defaultValue="tb" className="gap-0">
      <ListCard>
        <ListTabsList
          aria-label="Ledger"
          end={
            <div className="flex items-center whitespace-nowrap text-[12.5px] text-muted-foreground">
              FY <span className="numeric ml-1 font-semibold text-foreground">{period?.fy}</span>
              <span className="max-sm:hidden">
                {" "}· Period <span className="numeric text-foreground">{period?.period}</span>
              </span>
              <StatusPill label={period?.status === "OPEN" || !period?.status ? "Open" : period.status[0] + period.status.slice(1).toLowerCase()} hue={period?.status === "OPEN" ? "emerald" : "amber"} size="xs" className="ml-2" />
            </div>
          }
        >
          <ListTabsTrigger value="tb" icon={<Scale className="size-3.5" />}>Trial balance</ListTabsTrigger>
          <ListTabsTrigger value="journal" icon={<BookOpen className="size-3.5" />} count={entries.length}>Journal</ListTabsTrigger>
          <ListTabsTrigger value="coa" icon={<ListTree className="size-3.5" />} count={accounts.length}>Accounts</ListTabsTrigger>
        </ListTabsList>

        <TabsContent value="tb">
          <ListBody className="md:first:rounded-t-none">
            {/* Debit and Credit are why anyone opens a trial balance, so they
              * hold nowrap and the account name is the column allowed to wrap.
              * Left as-is, a nowrap name plus w-24 + w-40 + w-40 of fixed
              * column hints (344px on its own) shoves both money columns off a
              * 375px screen behind a horizontal scroll. The hints and the cell
              * padding relax below sm:. */}
            <Table className="[&_td]:px-2.5 [&_th]:px-2.5 sm:[&_td]:px-4 sm:[&_th]:px-4">
              <TableHeader>
                <TableRow>
                  <TableHead className="sm:w-24">Code</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead className="text-right sm:w-40">Debit</TableHead>
                  <TableHead className="text-right sm:w-40">Credit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {trialBalance.rows.length === 0 ? (
                  <TableRow><TableCell colSpan={4} className="py-10 text-center text-[13px] text-muted-foreground">No postings yet. Use New journal entry above to post the first one; the trial balance fills from it.</TableCell></TableRow>
                ) : trialBalance.rows.map((r) => (
                  <TableRow key={r.code}>
                    <TableCell className="numeric text-detail text-muted-foreground">{r.code}</TableCell>
                    <TableCell className="whitespace-normal text-body"><b className="font-[620]">{r.name}</b></TableCell>
                    <TableCell className="numeric whitespace-nowrap text-right text-body">{r.debit ? formatINR(r.debit) : ""}</TableCell>
                    <TableCell className="numeric whitespace-nowrap text-right text-body">{r.credit ? formatINR(r.credit) : ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              {trialBalance.rows.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 bg-muted/20 text-body font-semibold">
                    <td className="px-2.5 py-2.5 sm:px-4" colSpan={2}>Total {trialBalance.balanced ? <StatusPill label="Balanced" hue="emerald" size="xs" className="ml-2" /> : <StatusPill label="Out of balance" hue="red" size="xs" className="ml-2" />}</td>
                    <td className="numeric whitespace-nowrap px-2.5 py-2.5 text-right sm:px-4">{formatINR(trialBalance.totalDebit)}</td>
                    <td className="numeric whitespace-nowrap px-2.5 py-2.5 text-right sm:px-4">{formatINR(trialBalance.totalCredit)}</td>
                  </tr>
                </tfoot>
              )}
            </Table>
          </ListBody>
        </TabsContent>

        <TabsContent value="journal">
          {entries.length === 0 ? (
            <p className="p-10 text-center text-[13.5px] text-muted-foreground">No journal entries yet. Invoices, receipts and payouts post here by themselves; use New journal entry for anything else.</p>
          ) : (
            <div className="divide-y divide-border">
              {entries.map((e) => <EntryCard key={e.id} entry={e} />)}
            </div>
          )}
        </TabsContent>

        <TabsContent value="coa">
          <ListBody className="md:first:rounded-t-none">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">Code</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead className="w-32">Type</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {accounts.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="numeric text-detail text-muted-foreground">{a.code}</TableCell>
                    <TableCell className="text-body">{a.name}</TableCell>
                    <TableCell><StatusPill label={a.type[0] + a.type.slice(1).toLowerCase()} hue="slate" size="xs" /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ListBody>
        </TabsContent>
      </ListCard>
    </Tabs>
  );
}

function EntryCard({ entry }: { entry: Entry }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  async function reverse() {
    const reason = window.prompt("Reason for reversal?");
    if (!reason) return;
    setBusy(true); await reverseEntry(entry.id, reason); setBusy(false); router.refresh();
  }
  return (
    <div className="px-[15px] py-3.5 sm:px-[22px] sm:py-4">
      {/* Entry no + narration + two status pills on one side and the date +
        * Reverse button on the other is well over 375px, so both groups wrap
        * rather than pushing the card past the viewport. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="numeric text-detail text-muted-foreground">{entry.entryNo}</span>
          <span className="text-body font-medium break-words">{entry.narration ?? "—"}</span>
          <StatusPill label={entry.status[0] + entry.status.slice(1).toLowerCase()} hue={entry.status === "POSTED" ? "emerald" : entry.status === "REVERSED" ? "slate" : "amber"} size="xs" />
          <StatusPill label={entry.sourceModule[0] + entry.sourceModule.slice(1).toLowerCase()} hue="blue" size="xs" />
        </div>
        <div className="flex items-center gap-2 text-detail text-muted-foreground">
          <span className="numeric">{formatDate(entry.date)}</span>
          {entry.status === "POSTED" && <Button variant="ghost" size="sm" className="h-10 gap-1 text-muted-foreground hover:text-foreground sm:h-8" disabled={busy} onClick={reverse}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />} Reverse</Button>}
        </div>
      </div>
      <div className="mt-2.5 space-y-1 rounded-[10px] bg-muted/30 px-3 py-2">
        {entry.lines.map((l, i) => (
          /* gap-2 and w-24 on a phone: two w-28 money columns plus gap-3 eat
           * 248 of the ~300px inside the card, leaving the account name barely
           * a word. The amount columns keep their full desktop width from sm:. */
          <div key={i} className="flex items-center gap-2 text-detail sm:gap-3">
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{l.account}</span>
            <span className="numeric w-24 shrink-0 text-right sm:w-28">{l.debit ? formatINR(l.debit) : ""}</span>
            <span className="numeric w-24 shrink-0 text-right sm:w-28">{l.credit ? formatINR(l.credit) : ""}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SetupPanel() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<string | null>(null);
  async function run() {
    setBusy(true); const res = await seedFinance(); setBusy(false);
    setMsg(res.success ? `Seeded ${res.data.accounts} accounts. DB balance guard: ${res.data.guard ? "installed ✓" : "app-layer only"}.` : res.error);
    router.refresh();
  }
  return (
    <div className={`${LOOK_CARD} mx-auto max-w-lg p-10 text-center`}>
      <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary"><ShieldCheck className="size-6" /></div>
      <h3 className={`mt-4 ${LOOK_CARD_TITLE}`}>Set up Finance</h3>
      <p className="mx-auto mt-1.5 max-w-sm text-[13px] leading-relaxed text-muted-foreground">
        This adds the standard chart of accounts, opens the current period and switches on the check that every posted entry balances (debits equal credits).
      </p>
      <button type="button" onClick={run} disabled={busy} className={`${LOOK_BUTTON_MAIN} mt-5`}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Set up Finance</button>
      {msg && <p className="mt-3 text-body text-muted-foreground">{msg}</p>}
    </div>
  );
}
