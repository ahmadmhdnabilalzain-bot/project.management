/** A small construction chart and helpers shared by the tests. */
import { buildChart } from './chart.js';
import type { Draft, Line } from './entry.js';
import { openLedger, type Ledger } from './ledger.js';
import { openCalendar } from './periods.js';

const account = (
  code: string,
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense',
  extra: Partial<Parameters<typeof buildChart>[0][number]> = {},
) => ({ code, type, nameEn: `Account ${code}`, nameAr: `حساب ${code}`, ...extra });

export const ACCOUNTS = [
  account('1000', 'asset', { control: 'bank' }),
  account('1100', 'asset', { control: 'receivable' }),
  account('1200', 'asset', { control: 'input_tax' }),
  account('2000', 'liability', { control: 'payable' }),
  account('2100', 'liability', { control: 'output_tax' }),
  account('3000', 'equity'),
  account('3100', 'equity', { control: 'retained_earnings' }),
  account('4000', 'income'),
  account('5000', 'expense', { requiresProject: true }),
  account('5900', 'expense'),
  account('5999', 'expense', { closed: true }),
];

export const books = (): Ledger => openLedger(buildChart(ACCOUNTS), openCalendar('2026-01'));

export const dr = (code: string, amount: bigint, extra: Partial<Line> = {}): Line => ({
  account: code,
  side: 'debit',
  amount,
  ...extra,
});

export const cr = (code: string, amount: bigint, extra: Partial<Line> = {}): Line => ({
  account: code,
  side: 'credit',
  amount,
  ...extra,
});

export const draft = (date: string, lines: readonly Line[], extra: Partial<Draft> = {}): Draft => ({
  date,
  memo: 'A test entry',
  preparedBy: 'amal',
  lines,
  ...extra,
});

/** Capital paid into the bank. */
export const capital = (date: string, amount = 100_000n): Draft =>
  draft(date, [dr('1000', amount), cr('3000', amount)]);
