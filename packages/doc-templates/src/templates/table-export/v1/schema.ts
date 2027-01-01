import { z } from 'zod';
import { calendarDate, line } from '../../../core/fields.js';

export const MAX_COLUMNS = 8;
/** About 30 pages of one-line rows; the renderer's page limit is the last word. */
export const MAX_ROWS = 1_000;
const MAX_CELL = 2_000;

// What the field rules refuse, removed here instead: one stray character in one record must not
// stop the export of the whole list.
// eslint-disable-next-line no-control-regex -- removing control characters is the point
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f]+/gu;
const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

function printable(value: unknown, max: number): unknown {
  if (typeof value !== 'string') return value;
  const clean = value
    .toWellFormed()
    .replace(UNPRINTABLE, ' ')
    .replace(DIRECTION_MARKS, '')
    .trim()
    .slice(0, max)
    // The cut can split a two-unit character.
    .toWellFormed()
    .trim();
  return clean === '' ? null : clean;
}

/**
 * A name from a record made fit for one line of the page, such as a company's name on the
 * letterhead. Names have no limit of their own, and a long one must not stop an export.
 */
export const fittedLine = (value: string, max = 160): string =>
  (printable(value, max) as string | null) ?? '–';

const cell = z.preprocess((value) => printable(value, MAX_CELL), z.string().nullable());
const heading = (max: number) => z.preprocess((value) => printable(value, max), line(max));

export const CELL_KINDS = ['text', 'token', 'integer', 'date'] as const;

export const tableExportSchema = z
  .strictObject({
    title: heading(160),
    projectName: heading(160),
    generatedOn: calendarDate,
    generatedBy: heading(160),
    columns: z
      .array(z.strictObject({ header: heading(80), kind: z.enum(CELL_KINDS) }))
      .min(1)
      .max(MAX_COLUMNS),
    rows: z.array(z.array(cell)).max(MAX_ROWS),
  })
  .superRefine(({ columns, rows }, context) => {
    rows.forEach((row, index) => {
      if (row.length === columns.length) return;
      context.addIssue({
        code: 'custom',
        path: ['rows', index],
        message: 'A row has one cell for each column',
      });
    });
  });

export type TableExportData = z.input<typeof tableExportSchema>;
export type TableExportModel = z.output<typeof tableExportSchema>;
