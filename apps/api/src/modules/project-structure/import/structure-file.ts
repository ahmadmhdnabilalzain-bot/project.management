/** The structure file of one project: its columns, and what a row may say on its own. */
import {
  isNodeTypeOf,
  MAX_TREE_DEPTH,
  NODE_CODE_PATTERN,
  type StructureFaultCode,
  type TreeKind,
} from '@pm/contracts';
import { CsvFault, readCsv, type CsvRecord } from './csv.js';

export const STRUCTURE_COLUMNS = [
  'code',
  'parent_code',
  'name_en',
  'name_ar',
  'node_type',
  'responsible_org',
] as const;
type Column = (typeof STRUCTURE_COLUMNS)[number];
const REQUIRED: readonly Column[] = ['code', 'parent_code', 'name_en', 'node_type'];

/** As in the baseline import (live progress report, §3.1). */
export const MAX_ROWS = 5000;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_NAME_LENGTH = 200;
/** How many column names a fault about the header repeats, and how much of each. */
const NAMES_SHOWN = 5;
const NAME_SHOWN_LENGTH = 40;
/** A row of the template that shows the shape: its English name starts with this. */
export const EXAMPLE_MARK = '(example)';
/** Where a number or a date cell is not what was typed: Excel keeps 001 as 1, a date as its day. */
const CODE_COLUMNS = ['code', 'parent_code'] as const;
/** A floor may be called 12: a whole number is a name as it is shown; a date or 1.5 is not. */
const NAME_COLUMNS = ['name_en', 'name_ar'] as const;

export interface Fault {
  readonly line: number;
  /** The column to look at; null where the whole row or file is meant. */
  readonly column: Column | null;
  readonly code: StructureFaultCode;
  /** What the words for the code are filled with: a column name, a node, a row. */
  readonly params?: Readonly<Record<string, string>>;
  /** English, for the command; the screens word the code themselves. */
  readonly message: string;
}

type Found = Omit<Fault, 'line'>;

export const fault = (
  code: StructureFaultCode,
  column: Column | null,
  message: string,
  params?: Readonly<Record<string, string>>,
): Found => ({ code, column, message, ...(params === undefined ? {} : { params }) });

export interface StructureRow {
  readonly line: number;
  readonly kind: TreeKind;
  readonly nodeType: string;
  readonly code: string;
  /** Codes from the top of the tree to this node, joined by `/`. */
  readonly key: string;
  /** The same of the parent; empty for a node at the top. */
  readonly parentKey: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly responsibleOrg: string | null;
}

export interface StructureFile {
  readonly rows: readonly StructureRow[];
  readonly faults: readonly Fault[];
  /** Rows of the template left in the file: they are not part of it. */
  readonly exampleRows: number;
}

const kindOf = (nodeType: string): TreeKind | null => {
  if (nodeType === 'project') return null;
  if (isNodeTypeOf('wbs', nodeType)) return 'wbs';
  return isNodeTypeOf('location', nodeType) ? 'location' : null;
};

/** The header is whatever the file says: it is looked through once, and quoted only in part. */
function headerFaults(header: readonly string[]): Found[] {
  const known: readonly string[] = STRUCTURE_COLUMNS;
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const name of header) (seen.has(name) ? repeated : seen).add(name);
  const unknown = [...seen].filter((name) => !known.includes(name));
  const missing = REQUIRED.filter((name) => !seen.has(name));
  const of = (code: StructureFaultCode, found: readonly string[], words: string) => {
    if (found.length === 0) return [];
    const shown = found.slice(0, NAMES_SHOWN).map((name) => name.slice(0, NAME_SHOWN_LENGTH));
    const columns = [...shown, ...(found.length > NAMES_SHOWN ? ['…'] : [])].join(', ');
    return [fault(code, null, `${words}: ${columns}.`, { columns })];
  };
  return [
    ...of('UNKNOWN_COLUMN', unknown, 'Unknown column'),
    ...of('MISSING_COLUMN', missing, 'Missing column'),
    ...of('REPEATED_COLUMN', [...repeated], 'Column given twice'),
  ];
}

function readRow(
  line: number,
  cell: (column: Column) => string,
): { row: StructureRow } | { faults: Found[] } {
  const faults: Found[] = [];
  const code = cell('code').toUpperCase();
  const parentKey = cell('parent_code').toUpperCase();
  const nodeType = cell('node_type').toLowerCase();
  const kind = kindOf(nodeType);
  const nameEn = cell('name_en');
  const nameAr = cell('name_ar');
  const responsibleOrg = cell('responsible_org');

  if (!NODE_CODE_PATTERN.test(code)) {
    faults.push(
      fault(
        'BAD_CODE',
        'code',
        'code: 1 to 32 letters, digits, "." or "-", starting with a letter or digit.',
      ),
    );
  }
  const parents = parentKey === '' ? [] : parentKey.split('/');
  if (!parents.every((part) => NODE_CODE_PATTERN.test(part))) {
    faults.push(
      fault(
        'BAD_PARENT',
        'parent_code',
        'parent_code: the codes from the top of the tree, joined by "/".',
      ),
    );
  }
  if (parents.length + 1 >= MAX_TREE_DEPTH) {
    faults.push(fault('TOO_DEEP', 'parent_code', 'The tree is too deep here.'));
  }
  if (kind === null) {
    faults.push(
      fault(
        'BAD_NODE_TYPE',
        'node_type',
        'node_type: package, activity, plot, zone, building, floor or unit.',
      ),
    );
  }
  if (nameEn === '') faults.push(fault('NAME_REQUIRED', 'name_en', 'name_en is required.'));
  if (nameEn.length > MAX_NAME_LENGTH || nameAr.length > MAX_NAME_LENGTH) {
    const column = nameEn.length > MAX_NAME_LENGTH ? 'name_en' : 'name_ar';
    faults.push(
      fault('NAME_TOO_LONG', column, `A name is at most ${String(MAX_NAME_LENGTH)} characters.`),
    );
  }
  if (kind === 'location' && responsibleOrg !== '') {
    faults.push(
      fault(
        'COMPANY_ON_LOCATION',
        'responsible_org',
        'responsible_org is given for work packages and activities only.',
      ),
    );
  }
  if (faults.length > 0 || kind === null) return { faults };
  return {
    row: {
      line,
      kind,
      nodeType,
      code,
      key: [...parents, code].join('/'),
      parentKey,
      nameEn,
      nameAr: nameAr === '' ? null : nameAr,
      responsibleOrg: responsibleOrg === '' ? null : responsibleOrg,
    },
  };
}

/** Reads the whole file and lists every fault by line; nothing is written from a faulty file. */
export function readStructureFile(text: string): StructureFile {
  return readStructureRecords(() => readCsv(text));
}

/** The same for records read any way: `read` may refuse with a `CsvFault`. */
export function readStructureRecords(read: () => readonly CsvRecord[]): StructureFile {
  const refused = (line: number, found: readonly Found[]): StructureFile => ({
    rows: [],
    faults: found.map((one) => ({ line, ...one })),
    exampleRows: 0,
  });
  let records;
  try {
    records = read();
  } catch (error) {
    if (!(error instanceof CsvFault)) throw error;
    const found = fault('UNREADABLE', null, error.message, { reason: error.reason });
    return refused(error.line, [found]);
  }
  const [first, ...data] = records;
  if (first === undefined) return refused(1, [fault('EMPTY_FILE', null, 'The file is empty.')]);
  const header = first.fields.map((name) => name.trim().toLowerCase());
  const wrong = headerFaults(header);
  if (wrong.length > 0) return refused(first.line, wrong);
  if (data.length > MAX_ROWS) {
    const message = `More than ${String(MAX_ROWS)} rows.`;
    return refused(first.line, [fault('TOO_MANY_ROWS', null, message)]);
  }

  const rows: StructureRow[] = [];
  const faults: Fault[] = [];
  const seen = new Map<string, number>();
  let exampleRows = 0;
  for (const { line, fields, numeric, wholeNumbers } of data) {
    if (fields.length !== header.length) {
      const message = `${String(header.length)} values are expected.`;
      faults.push({ line, ...fault('VALUE_COUNT', null, message) });
      continue;
    }
    const cell = (column: Column) => (fields[header.indexOf(column)] ?? '').trim();
    if (cell('name_en').toLowerCase().startsWith(EXAMPLE_MARK)) {
      exampleRows += 1;
      continue;
    }
    // Before the other rules: a number that looks right is not what was typed.
    const isNumber = (column: Column) => numeric?.has(header.indexOf(column)) === true;
    const converted = [
      ...CODE_COLUMNS.filter(isNumber),
      ...NAME_COLUMNS.filter(
        (column) => isNumber(column) && !wholeNumbers?.has(header.indexOf(column)),
      ),
    ];
    if (converted.length > 0) {
      const message = 'A number or a date, not text: format the column as text and type it again.';
      faults.push(...converted.map((column) => ({ line, ...fault('NOT_TEXT', column, message) })));
      continue;
    }
    const read = readRow(line, cell);
    if ('faults' in read) {
      faults.push(...read.faults.map((one) => ({ line, ...one })));
      continue;
    }
    const identity = `${read.row.kind}:${read.row.key}`;
    const earlier = seen.get(identity);
    if (earlier !== undefined) {
      const message = `The same node as on line ${String(earlier)}.`;
      faults.push({ line, ...fault('DUPLICATE_ROW', 'code', message, { row: String(earlier) }) });
      continue;
    }
    seen.set(identity, line);
    rows.push(read.row);
  }
  return { rows, faults, exampleRows };
}
