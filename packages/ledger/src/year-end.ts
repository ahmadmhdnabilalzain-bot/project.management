/** The lines that move the result of the income and expense accounts into retained earnings. */
import type { Account, Chart } from './chart.js';
import { netOf, type Fils, type Line } from './entry.js';
import { LedgerError } from './errors.js';

const line = (account: string, net: Fils): Line => ({
  account,
  side: net > 0n ? 'debit' : 'credit',
  amount: net > 0n ? net : -net,
});

/** `balances` are debits less credits by account, up to the end of the year. */
export function closingLines(chart: Chart, balances: ReadonlyMap<string, Fils>): Line[] {
  const lines: Line[] = [];
  let retained: Account | undefined;
  for (const account of chart.values()) {
    if (account.control === 'retained_earnings') retained = account;
    const balance = balances.get(account.code) ?? 0n;
    const ofTheYear = account.type === 'income' || account.type === 'expense';
    if (ofTheYear && balance !== 0n) lines.push(line(account.code, -balance));
  }
  if (lines.length === 0) throw new LedgerError('NOTHING_TO_CLOSE');
  const result = netOf(lines);
  if (result !== 0n) {
    // A chart always has the account (`buildChart`); it may have been closed since.
    if (!retained || retained.closed) throw new LedgerError('RETAINED_EARNINGS_CLOSED');
    lines.push(line(retained.code, -result));
  }
  return lines;
}
