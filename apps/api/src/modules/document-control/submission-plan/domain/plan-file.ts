/**
 * The CSV file of a submission schedule, read into rows that pass the same rules as a typed row.
 * A system is named by its code and a subcontractor by its name; the service finds both.
 */
import {
  createSubmissionPlanItemSchema,
  type CreateSubmissionPlanItem,
  MAX_SUBMISSION_PLAN_ROWS,
} from '@pm/contracts';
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

const COLUMNS = [
  'kind',
  'title_en',
  'title_ar',
  'system_code',
  'subcontractor',
  'planned_submit_date',
  'review_days',
  'lead_time_days',
  'required_on_site_date',
];
const REQUIRED = ['kind', 'title_en', 'title_ar', 'planned_submit_date'];

export interface PlanRow {
  readonly line: number;
  readonly item: CreateSubmissionPlanItem;
  readonly systemCode: string | undefined;
  readonly subcontractor: string | undefined;
}

export interface PlanFile {
  readonly rows: readonly PlanRow[];
  readonly ignoredColumns: readonly string[];
}

const candidate = (row: CsvRow) =>
  filled({
    kind: cell(row, 'kind'),
    titleEn: cell(row, 'title_en'),
    titleAr: cell(row, 'title_ar'),
    plannedSubmitDate: cell(row, 'planned_submit_date'),
    reviewDays: numberIn(cell(row, 'review_days')),
    leadTimeDays: numberIn(cell(row, 'lead_time_days')),
    requiredOnSiteDate: cell(row, 'required_on_site_date'),
  });

export function readPlanFile(csv: string): PlanFile {
  const table = readCsvTable('csv', csv, {
    maxRows: MAX_SUBMISSION_PLAN_ROWS,
    known: COLUMNS,
    required: REQUIRED,
  });
  const faults: Fault[] = [];
  const rows: PlanRow[] = [];
  for (const row of table.rows) {
    const parsed = createSubmissionPlanItemSchema.safeParse(candidate(row));
    if (!parsed.success) {
      faults.push(...faultsOf('csv', row.line, parsed.error));
      continue;
    }
    rows.push({
      line: row.line,
      item: parsed.data,
      systemCode: cell(row, 'system_code')?.toUpperCase(),
      subcontractor: cell(row, 'subcontractor'),
    });
  }
  refuseFaults(faults);
  return { rows, ignoredColumns: table.ignoredColumns };
}
