/**
 * The two CSV files of an import, read into rows that pass the same rules as a typed row. Refused
 * as a whole when any line is wrong, so a load is never partly done.
 */
import {
  MAX_REQUIREMENT_CLAUSES,
  MAX_REQUIREMENT_MAKERS,
  type RequirementClause,
  requirementClauseSchema,
  type RequirementMaker,
  requirementMakerSchema,
  systemCodeSchema,
} from '@pm/contracts';
import type { z } from 'zod';
import {
  cell,
  type Fault,
  faultsOf,
  filled,
  numberIn,
  readCsvTable,
  refuseFaults,
} from '../../../../platform/csv/checked-rows.js';
import type { CsvRow } from '../../../../platform/csv/csv.js';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';

const MAX_SYSTEMS = 50;

const CLAUSE_COLUMNS = [
  'system_code',
  'clause',
  'text_en',
  'text_ar',
  'mandatory',
  'kind',
  'value',
  'min',
  'max',
  'unit',
  'options',
  'standards',
  'match',
  'expected',
];
const MAKER_COLUMNS = ['system_code', 'maker', 'origin', 'note'];

/** A list is `null` when no line of its file names the system: the draft keeps that list. */
export interface SystemRows {
  clauses: RequirementClause[] | null;
  makers: RequirementMaker[] | null;
}

export interface RequirementFiles {
  readonly systems: ReadonlyMap<string, SystemRows>;
  readonly ignoredColumns: readonly string[];
}

/** `yes` and `no` become booleans; anything else is left for the schema to refuse. */
const yesNo = (text: string | undefined): unknown =>
  text === 'yes' ? true : text === 'no' ? false : text;

const list = (text: string | undefined): string[] | undefined =>
  text
    ?.split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '');

const clauseCandidate = (row: CsvRow) => {
  const text = filled({ en: cell(row, 'text_en'), ar: cell(row, 'text_ar') });
  return filled({
    clause: cell(row, 'clause'),
    text,
    mandatory: yesNo(cell(row, 'mandatory')),
    kind: cell(row, 'kind'),
    value: numberIn(cell(row, 'value')),
    min: numberIn(cell(row, 'min')),
    max: numberIn(cell(row, 'max')),
    unit: cell(row, 'unit'),
    options: list(cell(row, 'options')),
    standards: list(cell(row, 'standards')),
    match: cell(row, 'match'),
    expected: yesNo(cell(row, 'expected')),
  });
};

const makerCandidate = (row: CsvRow) =>
  filled({ name: cell(row, 'maker'), origin: cell(row, 'origin'), note: cell(row, 'note') });

export function readRequirementFiles(clausesCsv: string, makersCsv?: string): RequirementFiles {
  const systems = new Map<string, SystemRows>();
  const faults: Fault[] = [];
  const ignored = new Set<string>();

  const each = <T>(
    file: string,
    csv: string,
    maxRows: number,
    known: string[],
    required: string[],
    schema: z.ZodType<T>,
    candidate: (row: CsvRow) => Record<string, unknown>,
    keep: (system: SystemRows, row: T) => void,
  ) => {
    const table = readCsvTable(file, csv, { maxRows, known, required });
    for (const column of table.ignoredColumns) ignored.add(column);
    for (const row of table.rows) {
      const code = systemCodeSchema.safeParse(cell(row, 'system_code') ?? '');
      const parsed = schema.safeParse(candidate(row));
      if (!code.success) faults.push(...faultsOf(file, row.line, code.error));
      if (!parsed.success) faults.push(...faultsOf(file, row.line, parsed.error));
      if (!code.success || !parsed.success) continue;
      let system = systems.get(code.data);
      if (system === undefined) {
        system = { clauses: null, makers: null };
        systems.set(code.data, system);
      }
      keep(system, parsed.data);
    }
  };

  each(
    'clausesCsv',
    clausesCsv,
    MAX_SYSTEMS * MAX_REQUIREMENT_CLAUSES,
    CLAUSE_COLUMNS,
    ['system_code', 'clause', 'text_en', 'text_ar', 'mandatory', 'kind'],
    requirementClauseSchema,
    clauseCandidate,
    (system, row) => (system.clauses ??= []).push(row),
  );
  if (makersCsv !== undefined) {
    each(
      'makersCsv',
      makersCsv,
      MAX_SYSTEMS * MAX_REQUIREMENT_MAKERS,
      MAKER_COLUMNS,
      ['system_code', 'maker'],
      requirementMakerSchema,
      makerCandidate,
      (system, row) => (system.makers ??= []).push(row),
    );
  }

  refuseFaults(faults);
  if (systems.size > MAX_SYSTEMS) {
    throw new RequestValidationError([
      { path: 'clausesCsv', message: `At most ${MAX_SYSTEMS} systems in one load.` },
    ]);
  }
  return { systems, ignoredColumns: [...ignored] };
}
