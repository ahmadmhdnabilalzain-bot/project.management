/**
 * The salary file of the Wage Protection System: EDR and EVP records per person and one SCR record
 * (spec 06 §10.1). The layout comes from a bank's guide and is **unverified**. Nothing is sent: a
 * person uploads the file.
 */
import { dayNumber } from '../dates.js';
import {
  type SalaryFileEmployee,
  type SalaryFileInput,
  type SalaryFileProblem,
  salaryFileProblems,
} from './checks.js';
import { salaryColumns, VARIABLE_COLUMNS } from './columns.js';

export * from './checks.js';

export const SALARY_FILE_LAYOUT_VERSION = '0.1.0';
/** First line of a file made from unchecked rules, so that no bank takes it. */
export const UNVERIFIED_LABEL = 'UNVERIFIED PAY RULES - NOT FOR SUBMISSION TO A BANK';

const FILS_PER_DIRHAM = 100;
const CURRENCY = 'AED';

export interface SalaryFile {
  readonly layoutVersion: string;
  readonly rulesVerified: boolean;
  readonly content: string;
  readonly employeeCount: number;
  readonly totalFils: number;
}

export type SalaryFileResult =
  | { readonly ok: true; readonly file: SalaryFile }
  | { readonly ok: false; readonly problems: readonly SalaryFileProblem[] };

/** Whole-number arithmetic, so that no amount passes through a fraction. */
function dirhams(fils: number): string {
  const rest = fils % FILS_PER_DIRHAM;
  return `${(fils - rest) / FILS_PER_DIRHAM}.${String(rest).padStart(2, '0')}`;
}

interface EmployeeRecords {
  readonly edr: string;
  /** Only where there is variable pay to detail. */
  readonly evp: string | null;
  readonly totalFils: number;
}

function employeeRecords(person: SalaryFileEmployee): EmployeeRecords {
  const { labourCardId, routingCode, account, payStart, payEnd, line } = person;
  const { fixedFils, variableFils } = salaryColumns(line);
  const variable = VARIABLE_COLUMNS.reduce((sum, column) => sum + variableFils[column], 0);
  // Half a day of unpaid leave counts as a day: the field takes whole days.
  const unpaidDays = Math.round(line.parts.find((part) => part.code === 'unpaid_time')?.days ?? 0);
  const edr = [
    'EDR',
    labourCardId,
    routingCode,
    account,
    payStart,
    payEnd,
    dayNumber(payEnd) - dayNumber(payStart) + 1,
    dirhams(fixedFils),
    dirhams(variable),
    unpaidDays,
  ].join(',');
  const evp = [
    'EVP',
    labourCardId,
    routingCode,
    ...VARIABLE_COLUMNS.map((column) => dirhams(variableFils[column])),
  ].join(',');
  return { edr, evp: variable > 0 ? evp : null, totalFils: fixedFils + variable };
}

/** The file, or every reason that it cannot be made. */
export function buildSalaryFile(input: SalaryFileInput): SalaryFileResult {
  const problems = salaryFileProblems(input);
  if (problems.length > 0) return { ok: false, problems };

  const people = input.employees.map(employeeRecords);
  const totalFils = people.reduce((sum, person) => sum + person.totalFils, 0);
  const rulesVerified = input.employees.every(({ line }) => line.rulesVerified);
  const [year, month] = input.month.split('-');
  const control = [
    'SCR',
    input.employerId,
    input.employerRoutingCode,
    input.createdOn,
    input.createdAt,
    `${month}${year}`,
    input.employees.length,
    dirhams(totalFils),
    CURRENCY,
    input.reference ?? '',
  ].join(',');
  const lines = [
    ...(rulesVerified ? [] : [UNVERIFIED_LABEL]),
    // The guide's order: every EDR, then every EVP, then the control record.
    ...people.map((person) => person.edr),
    ...people.flatMap((person) => person.evp ?? []),
    control,
  ];
  return {
    ok: true,
    file: {
      layoutVersion: SALARY_FILE_LAYOUT_VERSION,
      rulesVerified,
      content: `${lines.join('\r\n')}\r\n`,
      employeeCount: input.employees.length,
      totalFils,
    },
  };
}
