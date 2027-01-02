/**
 * The two CSV files of an import, read into rows that pass the same rules as a typed row. Refused
 * as a whole when any line is wrong, so a load is never partly done.
 */
import {
  isMoneyGuardIssue,
  MAX_REQUIREMENT_CLAUSES,
  MAX_REQUIREMENT_MAKERS,
  moneyGuardRuleOf,
  type ProblemFieldError,
  type RequirementClause,
  requirementClauseSchema,
  type RequirementMaker,
  requirementMakerSchema,
  systemCodeSchema,
} from '@pm/contracts';
import type { z } from 'zod';
import { CsvError, readTable, type CsvRow } from '../../../../platform/csv/csv.js';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';
import { MoneyInTextError } from '../../../../platform/money-guard/money-in-text.error.js';

const MAX_SYSTEMS = 50;
/** Enough to correct a file by. */
const MAX_ERRORS = 50;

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

interface Fault {
  readonly error: ProblemFieldError;
  /** Set when the money guard refused the cell. */
  readonly moneyRule?: string;
}

const faultsOf = (file: string, line: number, error: z.ZodError): Fault[] =>
  error.issues.map((issue) => {
    const moneyRule = isMoneyGuardIssue(issue) ? (moneyGuardRuleOf(issue) ?? 'unknown') : undefined;
    return {
      error: { path: `${file}.line.${line}.${issue.path.join('.')}`, message: issue.message },
      ...(moneyRule === undefined ? {} : { moneyRule }),
    };
  });

function read(file: string, csv: string, maxRows: number, known: string[], required: string[]) {
  try {
    return readTable(new TextEncoder().encode(csv), { maxRows, known, required });
  } catch (cause) {
    if (!(cause instanceof CsvError)) throw cause;
    const path = cause.line === undefined ? file : `${file}.line.${cause.line}`;
    const column = cause.column === undefined ? '' : ` (${cause.column})`;
    throw new RequestValidationError([{ path, message: `${cause.code}${column}` }], { cause });
  }
}

const cell = ({ cells }: CsvRow, column: string): string | undefined => {
  const value = (cells[column] ?? '').trim();
  return value === '' ? undefined : value;
};

/** `yes` and `no` become booleans; anything else is left for the schema to refuse. */
const yesNo = (text: string | undefined): unknown =>
  text === 'yes' ? true : text === 'no' ? false : text;

const numberIn = (text: string | undefined): unknown =>
  text === undefined || Number.isNaN(Number(text)) ? text : Number(text);

const list = (text: string | undefined): string[] | undefined =>
  text
    ?.split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '');

/** Only the cells that are filled, so that the schema refuses one that does not fit the kind. */
const filled = (values: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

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
    const table = read(file, csv, maxRows, known, required);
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

  const [first] = faults;
  if (first !== undefined && faults.every((fault) => fault.moneyRule !== undefined)) {
    throw new MoneyInTextError(first.error.path, first.moneyRule ?? 'unknown');
  }
  if (first !== undefined) {
    throw new RequestValidationError(faults.slice(0, MAX_ERRORS).map((fault) => fault.error));
  }
  if (systems.size > MAX_SYSTEMS) {
    throw new RequestValidationError([
      { path: 'clausesCsv', message: `At most ${MAX_SYSTEMS} systems in one load.` },
    ]);
  }
  return { systems, ignoredColumns: [...ignored] };
}
