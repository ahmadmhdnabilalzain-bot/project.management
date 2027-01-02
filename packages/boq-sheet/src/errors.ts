/** Why a file as a whole is refused. */

export type SheetReadCode =
  | 'TOO_LARGE'
  | 'TOO_MANY_ROWS'
  | 'CELL_TOO_LONG'
  | 'ENCODING'
  | 'QUOTING'
  | 'EMPTY'
  | 'NOT_A_WORKBOOK';

export class SheetError extends Error {
  constructor(
    readonly code: SheetReadCode,
    readonly line?: number,
    options?: ErrorOptions,
  ) {
    super(`The file was refused: ${code}.`, options);
    this.name = 'SheetError';
  }
}
