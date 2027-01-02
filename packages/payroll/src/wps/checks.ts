/**
 * What must hold before a salary file is made (design payroll.md §10). These are platform checks
 * on a layout no official specification confirms. A problem names the person and the field, never
 * a value: problems reach screens and logs.
 */
import { datesOfMonth, isCalendarDate, type IsoDate } from '../dates.js';
import type { PayLine } from '../pay-line.js';
import { isUnsupportedZone, type ProjectZone } from '../zone.js';

export interface SalaryFileEmployee {
  /** The caller's own id for the person, used to name a problem. */
  readonly ref: string;
  readonly labourCardId: string;
  readonly routingCode: string;
  /** IBAN or account number. */
  readonly account: string;
  readonly payStart: IsoDate;
  readonly payEnd: IsoDate;
  readonly line: PayLine;
}

export interface SalaryFileInput {
  readonly employerId: string;
  readonly employerRoutingCode: string;
  /** `YYYY-MM`. */
  readonly month: string;
  /** When the file is made, UAE time; the caller reads the clock. */
  readonly createdOn: IsoDate;
  /** `HHMM`. */
  readonly createdAt: string;
  readonly reference?: string;
  /** Every project the people of the file worked on in the month; never empty. */
  readonly projectZones: readonly ProjectZone[];
  readonly employees: readonly SalaryFileEmployee[];
}

export type SalaryFileProblem =
  | { readonly code: 'zone_not_supported' | 'no_employees' }
  | { readonly code: 'field_invalid'; readonly field: string; readonly ref?: string }
  | {
      readonly code:
        'line_not_ready' | 'line_of_another_month' | 'duplicate_person' | 'nothing_to_pay';
      readonly ref: string;
    };

const LABOUR_CARD = /^[A-Za-z0-9]{14,35}$/u;
const EMPLOYER_ID = /^[A-Za-z0-9]{13,35}$/u;
const ROUTING = /^\d{9}$/u;
const ACCOUNT = /^[A-Za-z0-9]{1,23}$/u;
const TIME = /^([01]\d|2[0-3])[0-5]\d$/u;
/** No comma, quote or line break: a value must not add a field or a record. */
const REFERENCE = /^[A-Za-z0-9 _/-]{0,35}$/u;

const invalid = (fields: readonly (readonly [string, boolean])[], ref?: string) =>
  fields
    .filter(([, ok]) => !ok)
    .map(([field]): SalaryFileProblem => ({
      code: 'field_invalid',
      field,
      ...(ref === undefined ? {} : { ref }),
    }));

function employeeProblems(
  person: SalaryFileEmployee,
  month: string,
  monthDates: readonly IsoDate[],
): SalaryFileProblem[] {
  const { ref, line, payStart, payEnd } = person;
  const problems = invalid(
    [
      ['labourCardId', LABOUR_CARD.test(person.labourCardId)],
      ['routingCode', ROUTING.test(person.routingCode)],
      ['account', ACCOUNT.test(person.account)],
      ['payStart', monthDates.includes(payStart)],
      ['payEnd', monthDates.includes(payEnd) && payEnd >= payStart],
    ],
    ref,
  );
  if (line.month !== month) problems.push({ code: 'line_of_another_month', ref });
  if (line.status !== 'ready' || line.netFils === null) {
    problems.push({ code: 'line_not_ready', ref });
  } else if (line.netFils <= 0) {
    problems.push({ code: 'nothing_to_pay', ref });
  }
  return problems;
}

function duplicates(employees: readonly SalaryFileEmployee[]): SalaryFileProblem[] {
  const seen = new Set<string>();
  const problems: SalaryFileProblem[] = [];
  for (const { ref, labourCardId } of employees) {
    if (seen.has(labourCardId)) problems.push({ code: 'duplicate_person', ref });
    seen.add(labourCardId);
  }
  return problems;
}

export function salaryFileProblems(input: SalaryFileInput): SalaryFileProblem[] {
  const monthDates = datesOfMonth(input.month);
  const problems = invalid([
    ['employerId', EMPLOYER_ID.test(input.employerId)],
    ['employerRoutingCode', ROUTING.test(input.employerRoutingCode)],
    ['createdAt', TIME.test(input.createdAt)],
    ['createdOn', isCalendarDate(input.createdOn)],
    // With no project named, nothing shows which employment law applies.
    ['projectZones', input.projectZones.length > 0],
    ['reference', REFERENCE.test(input.reference ?? '')],
  ]);
  if (input.projectZones.some(isUnsupportedZone)) problems.push({ code: 'zone_not_supported' });
  if (input.employees.length === 0) problems.push({ code: 'no_employees' });
  return [
    ...problems,
    ...input.employees.flatMap((person) => employeeProblems(person, input.month, monthDates)),
    ...duplicates(input.employees),
  ];
}
