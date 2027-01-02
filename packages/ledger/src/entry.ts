/** An entry before it is posted, and what is wrong with one. */
import type { Chart } from './chart.js';
import type { Problem } from './errors.js';

/** An amount in fils. `bigint`, so that no sum ever loses a fils. */
export type Fils = bigint;

export type Side = 'debit' | 'credit';

export type TaxCode = 'standard' | 'zero' | 'exempt' | 'out_of_scope' | 'reverse_charge';

export interface ForeignAmount {
  /** ISO 4217, not AED. */
  readonly currency: string;
  readonly amount: bigint;
  /** AED for one unit, as a decimal text, so that it is kept as it was applied. */
  readonly rate: string;
}

export interface Line {
  readonly account: string;
  readonly side: Side;
  /** In AED. Always positive: the side says which way it goes. */
  readonly amount: Fils;
  readonly party?: string;
  readonly project?: string;
  readonly costCode?: string;
  readonly taxCode?: TaxCode;
  readonly foreign?: ForeignAmount;
}

/**
 * The event of a document an entry was made from, with the two people its own module recorded for it. A caller
 * fills this from that module, never from what a person sends.
 */
export interface Source {
  readonly type: string;
  readonly id: string;
  /** What happened to it, such as `accrual` or `payment`. One entry for each. */
  readonly event: string;
  readonly preparedBy: string;
  readonly approvedBy: string;
}

export interface Draft {
  readonly date: string;
  readonly memo: string;
  readonly preparedBy: string;
  readonly lines: readonly Line[];
  readonly source?: Source;
}

const foreignIsValid = ({ currency, amount, rate }: ForeignAmount): boolean =>
  /^[A-Z]{3}$/.test(currency) &&
  currency !== 'AED' &&
  amount > 0n &&
  /^\d+(\.\d+)?$/.test(rate) &&
  /[1-9]/.test(rate);

function lineFaults(chart: Chart, line: Line): string[] {
  const account = chart.get(line.account);
  const faults: string[] = [];
  if (!account) faults.push('UNKNOWN_ACCOUNT');
  if (account?.closed) faults.push('ACCOUNT_CLOSED');
  if (line.amount <= 0n) faults.push('AMOUNT_NOT_POSITIVE');
  const subLedger = account?.control === 'receivable' || account?.control === 'payable';
  if (subLedger && !line.party?.trim()) faults.push('PARTY_REQUIRED');
  if (account?.requiresProject && !line.project?.trim()) faults.push('PROJECT_REQUIRED');
  if (line.foreign && !foreignIsValid(line.foreign)) faults.push('FOREIGN_AMOUNT_INVALID');
  return faults;
}

/** Debits less credits. Zero for a balanced set. */
export const netOf = (lines: readonly Line[]): Fils =>
  lines.reduce((sum, line) => sum + (line.side === 'debit' ? line.amount : -line.amount), 0n);

/** Every fault of the draft, so that the person corrects them in one go. */
export function draftProblems(chart: Chart, draft: Draft): Problem[] {
  const problems: Problem[] = [];
  if (!draft.memo.trim()) problems.push({ code: 'MEMO_REQUIRED' });
  if (draft.lines.length < 2) problems.push({ code: 'TOO_FEW_LINES' });
  draft.lines.forEach((line, index) => {
    for (const code of lineFaults(chart, line)) problems.push({ code, line: index });
  });
  if (netOf(draft.lines) !== 0n) problems.push({ code: 'NOT_BALANCED' });
  return problems;
}

/** Whether the document may be posted by one person: two others or more already stood behind it. */
export const isApproved = ({ type, id, event, preparedBy, approvedBy }: Source): boolean =>
  [type, id, event, preparedBy, approvedBy].every((value) => value.trim() !== '') &&
  preparedBy.trim() !== approvedBy.trim();

export const reversedLines = (lines: readonly Line[]): Line[] =>
  lines.map((line) => ({ ...line, side: line.side === 'debit' ? 'credit' : 'debit' }));
