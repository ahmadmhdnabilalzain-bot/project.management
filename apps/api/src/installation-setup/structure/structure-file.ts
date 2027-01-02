/** The structure file of one project: its columns, and what a row may say on its own. */
import { isNodeTypeOf, MAX_TREE_DEPTH, NODE_CODE_PATTERN, type TreeKind } from '@pm/contracts';
import { CsvFault, readCsv } from '../../platform/csv/read-csv.js';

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

export interface Fault {
  readonly line: number;
  readonly message: string;
}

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
}

const kindOf = (nodeType: string): TreeKind | null => {
  if (nodeType === 'project') return null;
  if (isNodeTypeOf('wbs', nodeType)) return 'wbs';
  return isNodeTypeOf('location', nodeType) ? 'location' : null;
};

function headerFaults(header: readonly string[]): string[] {
  const known: readonly string[] = STRUCTURE_COLUMNS;
  const unknown = header.filter((name) => !known.includes(name));
  const missing = REQUIRED.filter((name) => !header.includes(name));
  const repeated = header.filter((name, at) => header.indexOf(name) !== at);
  return [
    ...(unknown.length > 0 ? [`Unknown column: ${unknown.join(', ')}.`] : []),
    ...(missing.length > 0 ? [`Missing column: ${missing.join(', ')}.`] : []),
    ...(repeated.length > 0 ? [`Column given twice: ${repeated.join(', ')}.`] : []),
  ];
}

function readRow(
  line: number,
  cell: (column: Column) => string,
): { row: StructureRow } | { faults: string[] } {
  const faults: string[] = [];
  const code = cell('code').toUpperCase();
  const parentKey = cell('parent_code').toUpperCase();
  const nodeType = cell('node_type').toLowerCase();
  const kind = kindOf(nodeType);
  const nameEn = cell('name_en');
  const nameAr = cell('name_ar');
  const responsibleOrg = cell('responsible_org');

  if (!NODE_CODE_PATTERN.test(code)) {
    faults.push('code: 1 to 32 letters, digits, "." or "-", starting with a letter or digit.');
  }
  const parents = parentKey === '' ? [] : parentKey.split('/');
  if (!parents.every((part) => NODE_CODE_PATTERN.test(part))) {
    faults.push('parent_code: the codes from the top of the tree, joined by "/".');
  }
  if (parents.length + 1 >= MAX_TREE_DEPTH) faults.push('The tree is too deep here.');
  if (kind === null) {
    faults.push('node_type: package, activity, plot, zone, building, floor or unit.');
  }
  if (nameEn === '') faults.push('name_en is required.');
  if (nameEn.length > MAX_NAME_LENGTH || nameAr.length > MAX_NAME_LENGTH) {
    faults.push(`A name is at most ${String(MAX_NAME_LENGTH)} characters.`);
  }
  if (kind === 'location' && responsibleOrg !== '') {
    faults.push('responsible_org is given for work packages and activities only.');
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
  let records;
  try {
    records = readCsv(text);
  } catch (error) {
    if (!(error instanceof CsvFault)) throw error;
    return { rows: [], faults: [{ line: error.line, message: error.message }] };
  }
  const [first, ...data] = records;
  if (first === undefined)
    return { rows: [], faults: [{ line: 1, message: 'The file is empty.' }] };
  const header = first.fields.map((name) => name.trim().toLowerCase());
  const wrong = headerFaults(header);
  if (wrong.length > 0) {
    return { rows: [], faults: wrong.map((message) => ({ line: first.line, message })) };
  }
  if (data.length > MAX_ROWS) {
    const message = `More than ${String(MAX_ROWS)} rows.`;
    return { rows: [], faults: [{ line: first.line, message }] };
  }

  const rows: StructureRow[] = [];
  const faults: Fault[] = [];
  const seen = new Map<string, number>();
  for (const { line, fields } of data) {
    if (fields.length !== header.length) {
      faults.push({ line, message: `${String(header.length)} values are expected.` });
      continue;
    }
    const read = readRow(line, (column) => (fields[header.indexOf(column)] ?? '').trim());
    if ('faults' in read) {
      faults.push(...read.faults.map((message) => ({ line, message })));
      continue;
    }
    const identity = `${read.row.kind}:${read.row.key}`;
    const earlier = seen.get(identity);
    if (earlier !== undefined) {
      faults.push({ line, message: `The same node as on line ${String(earlier)}.` });
      continue;
    }
    seen.set(identity, line);
    rows.push(read.row);
  }
  return { rows, faults };
}
