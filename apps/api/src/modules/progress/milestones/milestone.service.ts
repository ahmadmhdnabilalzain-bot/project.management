import {
  type CertifyMilestone,
  type CreateMilestone,
  type HandoverCountdown,
  MAX_MILESTONES,
  type Milestone,
  type MilestoneList,
  type UpdateMilestone,
} from '@pm/contracts';
import { countdown, type WorkCalendar } from '@pm/progress';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type CalendarService, civilDate, dubaiDateOf } from '../../../platform/calendar/index.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import { leafIdsOf } from '../alerts/alert-readers.js';
import { type EvaluatorDependencies, evaluateProject } from '../alerts/evaluate-project.js';
import { loadProjectFacts, type ProjectFacts } from '../alerts/project-facts.js';
import { ProgressCommandError } from '../progress.errors.js';
import type { ProgressCaller } from '../progress.service.js';
import {
  forecastOf,
  type MilestoneRepository,
  type StoredMilestone,
} from './milestone.repository.js';

export interface MilestoneDependencies {
  readonly milestones: MilestoneRepository;
  readonly evaluator: EvaluatorDependencies;
  readonly calendars: CalendarService;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

const UNIQUE_CONSTRAINTS = ['milestone_code_uq', 'milestone_handover_uq'];

/**
 * The milestones of a project and the countdown to handover (design §4.4). Every method runs inside
 * the caller's `withScope` transaction. Who may call it is the route's decision. A change is judged
 * by the delay rules at once, in the same transaction.
 */
export class MilestoneService {
  constructor(private readonly deps: MilestoneDependencies) {}

  async list(tx: TenantTransaction, projectId: string): Promise<MilestoneList> {
    const today = this.today();
    const facts = await this.facts(tx, projectId, today);
    const stored = await this.deps.milestones.list(tx, projectId);
    const data = stored.map((row) => toMilestone(row, facts, today));
    const handover = data.find((item) => item.kind === 'handover');
    return {
      today,
      handover: handover === undefined ? null : await this.countdownTo(tx, handover, today),
      data,
    };
  }

  /**
   * The milestones as a report frozen for `dataDate` seals them: forecasts from the work claimed
   * and the plan on that day. A manual forecast keeps no history, so it is what is stated now.
   */
  async sealedAt(tx: TenantTransaction, projectId: string, dataDate: string): Promise<Milestone[]> {
    const { reads } = this.deps.evaluator;
    const facts = await loadProjectFacts(tx, reads, projectId, dataDate, 'asOfDay');
    const stored = await this.deps.milestones.list(tx, projectId);
    return stored.map((row) => toMilestone(row, facts, dataDate));
  }

  async create(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    body: CreateMilestone,
  ): Promise<Milestone> {
    await this.deps.evaluator.alerts.lock(tx, projectId);
    if ((await this.deps.milestones.count(tx, projectId)) >= MAX_MILESTONES) {
      throw new RequestValidationError([{ path: 'code', message: 'TOO_BIG' }]);
    }
    await this.assertActivities(tx, projectId, body.activityIds);
    const { activityIds, stage, ...fields } = body;
    const id = await duplicateAsRefusal(() =>
      this.deps.milestones.insert(tx, {
        ...fields,
        stageKey: stage,
        tenantId: caller.tenantId,
        projectId,
        createdBy: caller.userId,
      }),
    );
    const key = { tenantId: caller.tenantId, projectId, milestoneId: id };
    await this.deps.milestones.replaceActivities(tx, key, [...new Set(activityIds)]);
    return this.settle(tx, caller, projectId, id, 'progress.milestone_create');
  }

  async update(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    body: UpdateMilestone,
    expectedRowVersion: number,
  ): Promise<Milestone> {
    await this.deps.evaluator.alerts.lock(tx, projectId);
    await this.open(tx, projectId, id, expectedRowVersion);
    const { activityIds, stage, ...fields } = body;
    await this.deps.milestones.update(tx, id, { ...fields, stageKey: stage });
    if (activityIds !== undefined) {
      await this.assertActivities(tx, projectId, activityIds);
      const key = { tenantId: caller.tenantId, projectId, milestoneId: id };
      await this.deps.milestones.replaceActivities(tx, key, [...new Set(activityIds)]);
    }
    return this.settle(tx, caller, projectId, id, 'progress.milestone_update');
  }

  async certify(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    body: CertifyMilestone,
    expectedRowVersion: number,
  ): Promise<Milestone> {
    await this.deps.evaluator.alerts.lock(tx, projectId);
    await this.open(tx, projectId, id, expectedRowVersion);
    if (body.certifiedDate > this.today()) {
      throw new RequestValidationError([{ path: 'certifiedDate', message: 'TOO_BIG' }]);
    }
    await this.deps.milestones.update(tx, id, {
      certifiedDate: body.certifiedDate,
      certifiedBy: caller.userId,
      certifiedAt: this.deps.clock.now(),
    });
    return this.settle(tx, caller, projectId, id, 'progress.milestone_certify');
  }

  /** The milestone may still change: it exists, is not certified and is the version that was read. */
  private async open(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    expectedRowVersion: number,
  ): Promise<void> {
    const stored = await this.deps.milestones.forUpdate(tx, projectId, id);
    if (stored === null) {
      throw new ProgressCommandError('notFound', 'The milestone was not found.');
    }
    assertRowVersionMatches(expectedRowVersion, stored.rowVersion);
    if (stored.certifiedDate !== null) {
      throw new ProgressCommandError(
        'milestoneCertified',
        'A certified milestone does not change.',
      );
    }
  }

  /** Records the change, judges the delay rules again and answers with the milestone. */
  private async settle(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    action: string,
  ): Promise<Milestone> {
    const today = this.today();
    // Loaded once for the judging and the answer.
    const facts = await this.facts(tx, projectId, today);
    await evaluateProject(tx, this.deps.evaluator, {
      tenantId: caller.tenantId,
      projectId,
      today,
      facts,
      milestonesOnly: true,
    });
    const stored = await this.deps.milestones.forUpdate(tx, projectId, id);
    if (stored === null) throw new Error('A milestone that was just written is gone.');
    const result = toMilestone(stored, facts, today);
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'milestone',
      recordId: id,
      after: {
        projectId,
        code: result.code,
        plannedDate: result.plannedDate,
        certifiedDate: result.certifiedDate,
      },
    });
    return result;
  }

  private async assertActivities(
    tx: TenantTransaction,
    projectId: string,
    activityIds: readonly string[],
  ): Promise<void> {
    if (activityIds.length === 0) return;
    const leaves = new Set(leafIdsOf(await this.deps.evaluator.reads.nodes(tx, projectId)));
    if (activityIds.some((id) => !leaves.has(id))) {
      throw new ProgressCommandError(
        'referenceInvalid',
        'An activity is not a leaf of the project.',
      );
    }
  }

  private facts(tx: TenantTransaction, projectId: string, today: string): Promise<ProjectFacts> {
    return loadProjectFacts(tx, this.deps.evaluator.reads, projectId, today);
  }

  private async countdownTo(
    tx: TenantTransaction,
    handover: Milestone,
    today: string,
  ): Promise<HandoverCountdown> {
    const { id: milestoneId, plannedDate, forecastDate, certifiedDate } = handover;
    const base = { milestoneId, plannedDate, forecastDate, certifiedDate };
    // The count stops at certification (L-042).
    if (certifiedDate !== null) return { ...base, calendarDays: null, workingDays: null };
    const tenantCalendar = await this.deps.calendars.forTenant(tx);
    const calendar: WorkCalendar = {
      isWorkingDay: (day) => tenantCalendar.isWorkingDay(civilDate(day)),
    };
    return { ...base, ...countdown(today, plannedDate, calendar) };
  }

  private today(): string {
    return dubaiDateOf(this.deps.clock.now());
  }
}

async function duplicateAsRefusal<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (!UNIQUE_CONSTRAINTS.some((constraint) => isUniqueViolation(error, constraint))) throw error;
    throw new ProgressCommandError('milestoneDuplicate', 'The milestone is already there.', {
      cause: error,
    });
  }
}

function toMilestone(row: StoredMilestone, facts: ProjectFacts, today: string): Milestone {
  const forecast = forecastOf(row, facts.leaves);
  const certified = row.certifiedDate !== null;
  return {
    id: row.id,
    code: row.code,
    kind: row.kind as Milestone['kind'],
    nameEn: row.nameEn,
    nameAr: row.nameAr,
    stage: row.stageKey as Milestone['stage'],
    plannedDate: row.plannedDate,
    forecastDate: forecast.date,
    forecastSource: forecast.source,
    certifiedDate: row.certifiedDate,
    status: certified ? 'certified' : row.plannedDate < today ? 'overdue' : 'upcoming',
    activityIds: [...row.activityIds],
    rowVersion: row.rowVersion,
  };
}
