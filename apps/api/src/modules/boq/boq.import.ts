/**
 * Reading a file of a bill. The file is untrusted and is not kept: `@pm/boq-sheet` bounds what it
 * costs to read, and it is read before any row is locked. A file is taken whole or not at all.
 */
import {
  type BoqItemKind,
  BOQ_FAULTS_MAX,
  boqItemInputSchema,
  isMoneyFree,
  isMoneyGuardIssue,
  type ProblemFieldError,
} from '@pm/contracts';
import {
  type BoqFault,
  type BoqQuantities,
  type BoqRate,
  type BoqResult,
  parseBoqQuantities,
  parseBoqRates,
  readSheet,
  SheetError,
  type SheetRow,
} from '@pm/boq-sheet';
import { boqImportRefused } from './boq.errors.js';

const fieldError = (row: number, column: string | null, code: string): ProblemFieldError => ({
  path: `rows.${String(row)}.${column ?? 'file'}`,
  message: code,
});

const faultErrors = (faults: readonly BoqFault[]) =>
  faults.map((fault) => fieldError(fault.row, fault.column, fault.code));

function rowsOf(contentBase64: string): SheetRow[] {
  try {
    return readSheet(Buffer.from(contentBase64, 'base64'));
  } catch (error) {
    if (!(error instanceof SheetError)) throw error;
    throw boqImportRefused([fieldError(error.line ?? 0, null, error.code)]);
  }
}

function parsed<T>(result: BoqResult<T>): T {
  if (result.ok) return result.value;
  throw boqImportRefused(faultErrors(result.faults));
}

/**
 * An imported row passes the same schema as a typed one, so that a file cannot put into a shared
 * column what a person cannot type: an amount, or characters nobody sees.
 */
function textFaults({ sections, items }: BoqQuantities): ProblemFieldError[] {
  const ofSections = sections
    .filter((section) => !isMoneyFree(`${section.code} ${section.title}`.trim()))
    .map(() => fieldError(0, 'section', 'AMOUNT_IN_TEXT'));
  const ofItems = items.flatMap(({ row, section: _, ...item }) => {
    const checked = boqItemInputSchema.safeParse({ ...item, sectionId: null });
    return (checked.error?.issues ?? []).map((issue) =>
      fieldError(
        row,
        String(issue.path[0]),
        isMoneyGuardIssue(issue) ? 'AMOUNT_IN_TEXT' : 'TEXT_INVALID',
      ),
    );
  });
  return [...ofSections, ...ofItems].slice(0, BOQ_FAULTS_MAX);
}

export function readQuantities(contentBase64: string): BoqQuantities {
  const quantities = parsed(parseBoqQuantities(rowsOf(contentBase64)));
  const errors = textFaults(quantities);
  if (errors.length > 0) throw boqImportRefused(errors);
  return quantities;
}

export const readRates = (contentBase64: string): readonly BoqRate[] =>
  parsed(parseBoqRates(rowsOf(contentBase64)));

/** A rate goes on measured work and one sum on a line that is a sum. */
export const rateFits = (rate: BoqRate, kind: BoqItemKind): boolean =>
  'rateMinor' in rate === (kind === 'measured');

export const kindFaults = (rows: readonly BoqRate[]): ProblemFieldError[] =>
  rows.map((rate) => fieldError(rate.row, 'rate', 'KIND_MISMATCH')).slice(0, BOQ_FAULTS_MAX);
