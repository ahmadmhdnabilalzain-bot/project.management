/**
 * Reading an uploaded CSV file into rows that pass the same rules as a typed row. A file is refused
 * as a whole when any line is wrong, so a load is never partly done.
 */
import { isMoneyGuardIssue, moneyGuardRuleOf, type ProblemFieldError } from '@pm/contracts';
import type { z } from 'zod';
import { RequestValidationError } from '../errors/request-validation.error.js';
import { MoneyInTextError } from '../money-guard/money-in-text.error.js';
import { CsvError, readTable, type CsvRow } from './csv.js';

/** Enough to correct a file by. */
const MAX_ERRORS = 50;

export interface Fault {
  readonly error: ProblemFieldError;
  /** Set when the money guard refused the cell. */
  readonly moneyRule?: string;
}

export interface TableShape {
  readonly maxRows: number;
  readonly known: readonly string[];
  readonly required: readonly string[];
}

/** `file` names the field of the request, so a fault points at it. */
export function readCsvTable(file: string, csv: string, shape: TableShape) {
  try {
    return readTable(new TextEncoder().encode(csv), shape);
  } catch (cause) {
    if (!(cause instanceof CsvError)) throw cause;
    const path = cause.line === undefined ? file : `${file}.line.${cause.line}`;
    const column = cause.column === undefined ? '' : ` (${cause.column})`;
    throw new RequestValidationError([{ path, message: `${cause.code}${column}` }], { cause });
  }
}

export const faultsOf = (file: string, line: number, error: z.ZodError): Fault[] =>
  error.issues.map((issue) => {
    const moneyRule = isMoneyGuardIssue(issue) ? (moneyGuardRuleOf(issue) ?? 'unknown') : undefined;
    return {
      error: { path: `${file}.line.${line}.${issue.path.join('.')}`, message: issue.message },
      ...(moneyRule === undefined ? {} : { moneyRule }),
    };
  });

/** Money in the text is answered as such only when nothing else is wrong. */
export function refuseFaults(faults: readonly Fault[]): void {
  const [first] = faults;
  if (first === undefined) return;
  if (faults.every((fault) => fault.moneyRule !== undefined)) {
    throw new MoneyInTextError(first.error.path, first.moneyRule ?? 'unknown');
  }
  throw new RequestValidationError(faults.slice(0, MAX_ERRORS).map((fault) => fault.error));
}

export const cell = ({ cells }: CsvRow, column: string): string | undefined => {
  const value = (cells[column] ?? '').trim();
  return value === '' ? undefined : value;
};

export const numberIn = (text: string | undefined): unknown =>
  text === undefined || Number.isNaN(Number(text)) ? text : Number(text);

/** Only the cells that are filled, so that the schema refuses one that does not fit. */
export const filled = (values: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
