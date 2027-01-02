import { LedgerError, type Problem } from './errors.js';

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

/** An account that other parts of the books rely on. */
export type ControlKind =
  'receivable' | 'payable' | 'bank' | 'output_tax' | 'input_tax' | 'retained_earnings';

export interface Account {
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly type: AccountType;
  readonly control?: ControlKind;
  readonly requiresProject?: boolean;
  /** Takes no new line. An account with lines is closed, never removed. */
  readonly closed?: boolean;
}

export type Chart = ReadonlyMap<string, Account>;

const CONTROL_TYPES: Readonly<Record<ControlKind, AccountType>> = {
  receivable: 'asset',
  payable: 'liability',
  bank: 'asset',
  output_tax: 'liability',
  input_tax: 'asset',
  retained_earnings: 'equity',
};

export function buildChart(accounts: readonly Account[]): Chart {
  const chart = new Map<string, Account>();
  const problems: Problem[] = [];
  for (const account of accounts) {
    const fault = (code: string) => problems.push({ code, account: account.code });
    if (chart.has(account.code)) fault('DUPLICATE_CODE');
    if (!account.code.trim() || !account.nameEn.trim() || !account.nameAr.trim()) {
      fault('NAME_REQUIRED');
    }
    if (account.control && CONTROL_TYPES[account.control] !== account.type) {
      fault('CONTROL_TYPE_MISMATCH');
    }
    chart.set(account.code, Object.freeze({ ...account }));
  }
  if (accounts.filter((a) => a.control === 'retained_earnings').length !== 1) {
    problems.push({ code: 'ONE_RETAINED_EARNINGS_ACCOUNT' });
  }
  if (problems.length > 0) throw new LedgerError('CHART_INVALID', problems);
  return chart;
}
