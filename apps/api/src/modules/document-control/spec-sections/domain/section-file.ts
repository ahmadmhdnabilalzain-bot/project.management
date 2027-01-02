/** The CSV of a specification index, read into rows that pass the same rules as a typed row. */
import {
  createSpecSectionRequestSchema,
  MAX_SPEC_SECTION_ROWS,
  type CreateSpecSectionRequest,
  type ProblemFieldError,
} from '@pm/contracts';
import { CsvError, readTable, type CsvRow, type CsvTable } from '../../../../platform/csv/csv.js';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';
import { sectionKey } from '../section-key.js';

const COLUMNS = {
  section_no: 'sectionNo',
  title_en: 'titleEn',
  title_ar: 'titleAr',
  division: 'division',
} as const;

/** Enough to correct a file by; a file that is wrong everywhere is not listed line by line. */
const MAX_ERRORS = 50;

export interface SectionFile {
  readonly rows: readonly CreateSpecSectionRequest[];
  readonly ignoredColumns: readonly string[];
}

const table = (csv: string): CsvTable => {
  try {
    return readTable(new TextEncoder().encode(csv), {
      maxRows: MAX_SPEC_SECTION_ROWS,
      required: ['section_no', 'title_en'],
      known: Object.keys(COLUMNS),
    });
  } catch (cause) {
    if (!(cause instanceof CsvError)) throw cause;
    const path = cause.line === undefined ? 'csv' : `csv.line.${cause.line}`;
    const column = cause.column === undefined ? '' : ` (${cause.column})`;
    throw new RequestValidationError([{ path, message: `${cause.code}${column}` }], { cause });
  }
};

/** The cells of a row under the names of the API, without the empty ones. */
const candidate = ({ cells }: CsvRow): Record<string, string> =>
  Object.fromEntries(
    Object.entries(COLUMNS).flatMap(([column, field]) => {
      const value = cells[column] ?? '';
      return value === '' ? [] : [[field, value]];
    }),
  );

/** Refused as a whole when any line is wrong, so a load is never partly done. */
export function readSectionFile(csv: string): SectionFile {
  const { rows, ignoredColumns } = table(csv);
  const errors: ProblemFieldError[] = [];
  const read: CreateSpecSectionRequest[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const values = candidate(row);
    const parsed = createSpecSectionRequestSchema.safeParse(values);
    const path = (field: string) => `csv.line.${row.line}.${field}`;
    if (!parsed.success) {
      errors.push(
        ...parsed.error.issues.map(({ path: [field], message }) => ({
          path: path(String(field)),
          message,
        })),
      );
    } else if (seen.has(sectionKey(parsed.data.sectionNo))) {
      errors.push({ path: path('sectionNo'), message: 'This number is twice in the file.' });
    } else {
      read.push(parsed.data);
    }
    if (values['sectionNo'] !== undefined) seen.add(sectionKey(values['sectionNo']));
  }
  if (errors.length > 0) throw new RequestValidationError(errors.slice(0, MAX_ERRORS));
  return { rows: read, ignoredColumns };
}
