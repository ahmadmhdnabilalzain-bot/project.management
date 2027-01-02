/**
 * The due date by the programme (design §2.4): the planned start of the activity that waits for the
 * decision, less the lead time in working days. A date somebody types is `manual` and explained.
 */
import type { Principal } from '@pm/policy';
import { civilDate } from '../../platform/calendar/civil-date.js';
import {
  workingDaysBefore,
  type WorkingCalendar,
} from '../../platform/calendar/working-calendar.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { plannedStartOf } from '../progress/baseline-dates.js';
import { noProgrammeDate } from './decision.errors.js';
import type { DecisionRepository } from './decision.repository.js';

/** The columns that say when a decision is due and why that day. */
export interface DueDate {
  readonly dueOn: string;
  readonly dueBasis: 'manual' | 'programme_derived';
  readonly baselineId: string | null;
  readonly activityPlannedStart: string | null;
}

export const typedDueDate = (dueOn: string): DueDate => ({
  dueOn,
  dueBasis: 'manual',
  baselineId: null,
  activityPlannedStart: null,
});

export interface ProgrammeQuestion {
  readonly projectId: string;
  readonly wbsNodeId: string | null;
  readonly leadTimeWorkingDays: number | null;
  /** Who asks; left out where the platform moves a date it derived before. */
  readonly viewer?: Principal;
}

export interface ProgrammeDue extends DueDate {
  /** The one given, else the project's setting. */
  readonly leadTimeWorkingDays: number;
}

/** Null where the locked programme holds no start for the activity. */
export async function findProgrammeDue(
  tx: TenantTransaction,
  repository: Pick<DecisionRepository, 'defaultLeadTime'>,
  calendar: WorkingCalendar,
  { projectId, wbsNodeId, leadTimeWorkingDays, viewer }: ProgrammeQuestion,
): Promise<ProgrammeDue | null> {
  if (wbsNodeId === null) return null;
  const planned = await plannedStartOf(tx, projectId, wbsNodeId, viewer);
  if (planned === null) return null;
  const lead = leadTimeWorkingDays ?? (await repository.defaultLeadTime(tx, projectId));
  return {
    dueOn: workingDaysBefore(calendar, civilDate(planned.plannedStart), lead),
    dueBasis: 'programme_derived',
    baselineId: planned.baselineId,
    activityPlannedStart: planned.plannedStart,
    leadTimeWorkingDays: lead,
  };
}

export async function programmeDue(
  tx: TenantTransaction,
  repository: Pick<DecisionRepository, 'defaultLeadTime'>,
  calendar: WorkingCalendar,
  question: ProgrammeQuestion,
): Promise<ProgrammeDue> {
  const due = await findProgrammeDue(tx, repository, calendar, question);
  if (due === null) throw noProgrammeDate();
  return due;
}
