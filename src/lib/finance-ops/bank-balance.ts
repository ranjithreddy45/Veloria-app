// ============================================================
// finance-ops: which bank line is the last one of a day (F10). Lines from one
// statement often share a date, and a statement may list the day oldest-first
// or newest-first, so neither the date nor the import order says which line
// closed the day. The running balances do: each line's balance is the one
// before it plus its credit minus its debit. Pure.
// ============================================================

export interface DayLine {
  id: string;
  runningBalance: number;
  credit: number;
  debit: number;
  /** Import order (createdAt), oldest first in the input. */
  order: number;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const before = (l: DayLine) => l.runningBalance - l.credit + l.debit;

/**
 * The line that closed the day, and whether the balances prove it. With one
 * line, or when exactly one line's balance is not the opening balance of
 * another, it is certain. Otherwise the import order is read both ways and
 * used only if the balances chain in that direction; failing that, the last
 * imported line is taken and `certain` is false.
 */
export function lastLineOfDay(lines: readonly DayLine[]): { line: DayLine; certain: boolean } | null {
  if (!lines.length) return null;
  if (lines.length === 1) return { line: lines[0], certain: true };
  const ends = lines.filter((l) => !lines.some((o) => o.id !== l.id && near(before(o), l.runningBalance)));
  if (ends.length === 1) return { line: ends[0], certain: true };
  const byOrder = [...lines].sort((a, b) => a.order - b.order);
  const chains = (xs: DayLine[]) => xs.every((x, i) => i === 0 || near(before(x), xs[i - 1].runningBalance));
  if (chains(byOrder)) return { line: byOrder[byOrder.length - 1], certain: true }; // file was oldest-first
  const reversed = [...byOrder].reverse();
  if (chains(reversed)) return { line: reversed[reversed.length - 1], certain: true }; // newest-first
  return { line: byOrder[byOrder.length - 1], certain: false };
}
