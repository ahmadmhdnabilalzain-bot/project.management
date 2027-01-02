import { readTable } from '../../../platform/csv/csv.js';
import { date, decimal, type Fault, type ImportIssue, MAX_IMPORT_ISSUES } from './programme.js';

/**
 * The weekly baseline file (design §3.7): the cumulative planned percentage at each week ending,
 * for the whole project or a depth-1 package. Pure.
 */
const MAX_WEEKS = 520;
const MAX_SCOPES = 31;
const WEEK_MS = 7 * 86_400_000;
const BP_FULL = 10_000;
const PPM_PER_BP = 100;

export const WEEKLY_LIMITS = {
  maxRows: MAX_WEEKS * MAX_SCOPES,
  required: ['scopecode', 'weekending', 'plannedpct'],
  known: ['scopecode', 'weekending', 'plannedpct'],
} as const;

export interface WeekScope {
  readonly id: string;
  /** Empty for the whole project, else the code of a depth-1 package. */
  readonly code: string;
}

export interface WeekPoint {
  readonly scopeNodeId: string;
  readonly weekEnding: string;
  readonly plannedPpm: number;
}

export interface WeeklyPlan {
  readonly points: readonly WeekPoint[];
  readonly errors: readonly ImportIssue[];
  readonly rowCount: number;
  readonly ignoredColumns: readonly string[];
}

export function readWeekly(file: Uint8Array, scopes: readonly WeekScope[]): WeeklyPlan {
  const table = readTable(file, WEEKLY_LIMITS);
  const errors: ImportIssue[] = [];
  const points: (WeekPoint & { line: number })[] = [];
  const byCode = new Map(scopes.map((scope) => [scope.code.toUpperCase(), scope.id]));
  const report = (line: number, column: string, code: ImportIssue['code']): void => {
    if (errors.length < MAX_IMPORT_ISSUES) errors.push({ line, column, code });
  };
  for (const { line, cells } of table.rows) {
    const fault: Fault = (column, code) => {
      report(line, column, code);
    };
    const scopeNodeId = byCode.get((cells['scopecode'] ?? '').toUpperCase());
    if (scopeNodeId === undefined) fault('scopeCode', 'SCOPE_UNKNOWN');
    const weekEnding = date(cells['weekending'] ?? '', 'weekEnding', fault);
    if ((cells['plannedpct'] ?? '') === '') fault('plannedPct', 'REQUIRED');
    const bp = decimal(cells['plannedpct'] ?? '', 2, fault, 'plannedPct');
    if (bp !== null && bp > BP_FULL) fault('plannedPct', 'NUMBER_INVALID');
    if (scopeNodeId === undefined || weekEnding === '' || bp === null || bp > BP_FULL) continue;
    points.push({ line, scopeNodeId, weekEnding, plannedPpm: bp * PPM_PER_BP });
  }
  if (errors.length === 0) checkCurves(points, report);
  return {
    points: points.map(({ scopeNodeId, weekEnding, plannedPpm }) => ({
      scopeNodeId,
      weekEnding,
      plannedPpm,
    })),
    errors,
    rowCount: table.rows.length,
    ignoredColumns: table.ignoredColumns,
  };
}

function checkCurves(
  points: (WeekPoint & { line: number })[],
  report: (line: number, column: string, code: ImportIssue['code']) => void,
): void {
  points.sort((a, b) =>
    a.scopeNodeId === b.scopeNodeId
      ? a.weekEnding.localeCompare(b.weekEnding)
      : a.scopeNodeId.localeCompare(b.scopeNodeId),
  );
  let weeks = 0;
  points.forEach((point, index) => {
    const before = points[index - 1];
    const same = before?.scopeNodeId === point.scopeNodeId;
    weeks = same ? weeks + 1 : 1;
    if (weeks === MAX_WEEKS + 1) report(point.line, 'weekEnding', 'TOO_MANY_WEEKS');
    if (same) {
      if (Date.parse(point.weekEnding) - Date.parse(before.weekEnding) !== WEEK_MS) {
        report(point.line, 'weekEnding', 'WEEK_GAP');
      }
      if (point.plannedPpm < before.plannedPpm) report(point.line, 'plannedPct', 'FALLS');
    }
    const last = points[index + 1]?.scopeNodeId !== point.scopeNodeId;
    if (last && point.plannedPpm !== BP_FULL * PPM_PER_BP) {
      report(point.line, 'plannedPct', 'NOT_COMPLETE');
    }
  });
}
