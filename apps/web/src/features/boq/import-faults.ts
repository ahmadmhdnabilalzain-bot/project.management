import { ApiError } from '../../api/errors';

const CODES = [
  'TOO_LARGE',
  'TOO_MANY_ROWS',
  'CELL_TOO_LONG',
  'ENCODING',
  'QUOTING',
  'EMPTY',
  'NOT_A_WORKBOOK',
  'AMOUNT_IN_TEXT',
  'TEXT_INVALID',
  'KIND_MISMATCH',
  'AMOUNT_TOO_LARGE',
  'HEADINGS_NOT_FOUND',
  'NO_ITEMS',
  'ITEM_NO_MISSING',
  'ITEM_NO_TWICE',
  'DESCRIPTION_MISSING',
  'UNIT_MISSING',
  'QUANTITY_MISSING',
  'QUANTITY_INVALID',
  'RATE_INVALID',
  'TOO_LONG',
] as const;
export type FaultCode = (typeof CODES)[number];

const COLUMNS = [
  'itemNo',
  'descriptionEn',
  'descriptionAr',
  'description',
  'unit',
  'quantity',
  'rate',
  'amount',
  'section',
] as const;
export type FaultColumn = (typeof COLUMNS)[number];

export interface ImportFault {
  /** The row of the file, or 0 when the fault is of the file as a whole. */
  readonly row: number;
  readonly column: FaultColumn | undefined;
  readonly code: FaultCode | undefined;
}

/** The server names each fault as `rows.<row>.<column>` with a code as its message. */
export function importFaults(error: unknown): readonly ImportFault[] {
  if (!(error instanceof ApiError)) return [];
  return (error.problem?.errors ?? []).map(({ path, message }) => {
    const [, row, column] = path.split('.');
    return {
      row: Number(row) || 0,
      column: COLUMNS.find((one) => one === column),
      code: CODES.find((one) => one === message),
    };
  });
}
