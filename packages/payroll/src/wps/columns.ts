/**
 * The money of a pay line as the columns of the salary file (spec 06 §10.1). The file takes no
 * negative amount, so unpaid time and deductions come off the basic wage first and then off the
 * other columns. That order is a platform choice: **confirm it with the bank**.
 */
import { PayrollError } from '../errors.js';
import type { PayLine, PayPartCode } from '../pay-line.js';

/** The variable columns of the EVP record, in the order of the record. */
export const VARIABLE_COLUMNS = [
  'housing',
  'conveyance',
  'medical',
  'passage',
  'overtime',
  'other',
  'leaveEncashment',
] as const;
export type VariableColumn = (typeof VARIABLE_COLUMNS)[number];

export interface SalaryColumns {
  readonly fixedFils: number;
  readonly variableFils: Readonly<Record<VariableColumn, number>>;
}

/** Every part of a pay line, so that a new one cannot be left out of the file unnoticed. */
const COLUMN_OF: Readonly<Record<PayPartCode, VariableColumn | 'fixed' | null>> = {
  basic: 'fixed',
  allowance_housing: 'housing',
  allowance_conveyance: 'conveyance',
  allowance_medical: 'medical',
  allowance_passage: 'passage',
  allowance_other: 'other',
  overtime_day: 'overtime',
  overtime_night: 'overtime',
  rest_day: 'other',
  public_holiday: 'other',
  // Always a reduction: it has no column of its own.
  unpaid_time: null,
};

/** The columns of a line whose `netFils` is known; they add up to exactly that. */
export function salaryColumns(line: PayLine): SalaryColumns {
  const columns = new Map<VariableColumn | 'fixed', number>();
  let toTake = line.deductionFils;
  for (const { code, effect, fils } of line.parts) {
    const column = COLUMN_OF[code];
    if (effect === 'reduction') toTake += fils;
    else if (column !== null) columns.set(column, (columns.get(column) ?? 0) + fils);
  }
  for (const column of ['fixed', ...[...VARIABLE_COLUMNS].reverse()] as const) {
    const taken = Math.min(toTake, columns.get(column) ?? 0);
    columns.set(column, (columns.get(column) ?? 0) - taken);
    toTake -= taken;
  }
  const total = [...columns.values()].reduce((sum, fils) => sum + fils, 0);
  if (total !== line.netFils) {
    throw new PayrollError('line', 'has parts that do not add up to what is to be paid');
  }
  const variable = VARIABLE_COLUMNS.map((column) => [column, columns.get(column) ?? 0]);
  return {
    fixedFils: columns.get('fixed') ?? 0,
    variableFils: Object.fromEntries(variable) as Record<VariableColumn, number>,
  };
}
