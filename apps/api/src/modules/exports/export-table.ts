/**
 * A list as rows and columns, the one shape both export formats are written from. The module that
 * owns the list builds it from what the person's own screen shows (ADR-0017 D4).
 */
export type ExportColumnKind =
  /** Words a person typed. */
  | 'text'
  /** A code or a number of a document: read left to right in either language. */
  | 'token'
  /** `YYYY-MM-DD`. */
  | 'date'
  | 'integer';

export interface ExportColumn {
  readonly header: string;
  readonly kind: ExportColumnKind;
}

export type ExportCell = string | number | null;

export interface ExportTable {
  readonly title: string;
  readonly columns: readonly ExportColumn[];
  /** One cell for each column, in the order of the columns. */
  readonly rows: readonly (readonly ExportCell[])[];
}
