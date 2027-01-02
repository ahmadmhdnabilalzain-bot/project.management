/** Statements, computed from the posted entries by the month each was posted to. */
import type { AccountType } from './chart.js';
import { netOf, type Fils, type Line } from './entry.js';
import { LedgerError } from './errors.js';
import type { Ledger, PostedEntry } from './ledger.js';
import type { Month } from './periods.js';

const signed = (line: Line): Fils => (line.side === 'debit' ? line.amount : -line.amount);

const between = (ledger: Ledger, from: Month | null, to: Month): PostedEntry[] =>
  ledger.entries.filter((e) => (from === null || e.month >= from) && e.month <= to);

const add = (totals: Map<string, Fils>, key: string, amount: Fils): void => {
  totals.set(key, (totals.get(key) ?? 0n) + amount);
};

/** Debits less credits of each account, up to and including `through`. */
export function netBalances(ledger: Ledger, through: Month): Map<string, Fils> {
  const totals = new Map<string, Fils>();
  for (const entry of between(ledger, null, through)) {
    for (const line of entry.lines) add(totals, line.account, signed(line));
  }
  return totals;
}

export function trialBalance(ledger: Ledger, through: Month) {
  const rows = [...netBalances(ledger, through)]
    .filter(([, net]) => net !== 0n)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([account, net]) => ({
      account,
      debit: net > 0n ? net : 0n,
      credit: net < 0n ? -net : 0n,
    }));
  return {
    rows,
    totalDebit: rows.reduce((sum, row) => sum + row.debit, 0n),
    totalCredit: rows.reduce((sum, row) => sum + row.credit, 0n),
  };
}

const ofType = (ledger: Ledger, lines: readonly Line[], type: AccountType): Fils =>
  netOf(lines.filter((line) => ledger.chart.get(line.account)?.type === type));

/** Income, expense and result of a span of months, before the year end moves them away. */
export function profitAndLoss(ledger: Ledger, from: Month, to: Month) {
  const lines = between(ledger, from, to)
    .filter((entry) => !entry.closing)
    .flatMap((entry) => entry.lines);
  const income = -ofType(ledger, lines, 'income');
  const expense = ofType(ledger, lines, 'expense');
  return { income, expense, result: income - expense };
}

/** Assets equal liabilities, equity and the result not yet closed. */
export function balanceSheet(ledger: Ledger, through: Month) {
  const lines = between(ledger, null, through).flatMap((entry) => entry.lines);
  return {
    assets: ofType(ledger, lines, 'asset'),
    liabilities: -ofType(ledger, lines, 'liability'),
    equity: -ofType(ledger, lines, 'equity'),
    resultNotYetClosed: -ofType(ledger, lines, 'income') - ofType(ledger, lines, 'expense'),
  };
}

/** What each customer owes, or what is owed to each supplier. Parties at zero are left out. */
export function partyBalances(
  ledger: Ledger,
  control: 'receivable' | 'payable',
  through: Month,
): Map<string, Fils> {
  const totals = new Map<string, Fils>();
  for (const line of between(ledger, null, through).flatMap((entry) => entry.lines)) {
    if (ledger.chart.get(line.account)?.control !== control || !line.party) continue;
    add(totals, line.party, control === 'receivable' ? signed(line) : -signed(line));
  }
  return new Map([...totals].filter(([, amount]) => amount !== 0n));
}

/** One account over a span: amounts and balances are debits less credits. */
export function accountStatement(ledger: Ledger, account: string, from: Month, to: Month) {
  if (!ledger.chart.has(account)) throw new LedgerError('UNKNOWN_ACCOUNT');
  const of = (entry: PostedEntry) => netOf(entry.lines.filter((line) => line.account === account));
  const opening = ledger.entries
    .filter((entry) => entry.month < from)
    .reduce((sum, entry) => sum + of(entry), 0n);
  const lines = between(ledger, from, to)
    .filter((entry) => entry.lines.some((line) => line.account === account))
    .map((entry) => ({
      number: entry.number,
      date: entry.date,
      memo: entry.memo,
      amount: of(entry),
    }));
  const closing = lines.reduce((sum, line) => sum + line.amount, opening);
  return { opening, lines, closing };
}
