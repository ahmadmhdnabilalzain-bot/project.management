import {
  type CreateLookAheadItem,
  type LookAheadItem,
  type LookAheadList,
  type LookAheadQuery,
  MAX_LOOK_AHEAD_ITEMS,
  type UpdateLookAheadItem,
} from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { addDays, dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { Clock } from '../../../platform/events/clock.js';
import { leafIdsOf } from '../alerts/alert-readers.js';
import type { EvaluatorDependencies } from '../alerts/evaluate-project.js';
import { ProgressCommandError } from '../progress.errors.js';
import type { ProgressCaller } from '../progress.service.js';
import type { LookAheadRepository } from './look-ahead.repository.js';
import { toLookAheadItem } from './look-ahead.view.js';

export interface LookAheadDependencies {
  readonly items: LookAheadRepository;
  readonly reads: Pick<EvaluatorDependencies['reads'], 'nodes'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

/**
 * The manual look-ahead list. Every method runs inside the caller's `withScope` transaction. Who
 * may call it is the route's decision.
 */
export class LookAheadService {
  constructor(private readonly deps: LookAheadDependencies) {}

  async list(
    tx: TenantTransaction,
    projectId: string,
    query: LookAheadQuery,
  ): Promise<LookAheadList> {
    const today = dubaiDateOf(this.deps.clock.now());
    const window =
      query.weeks === undefined
        ? null
        : { from: today, to: addDays(today, Number(query.weeks) * 7 - 1) };
    const rows = await this.deps.items.list(tx, projectId, window, MAX_LOOK_AHEAD_ITEMS);
    return { today, data: rows.map(toLookAheadItem) };
  }

  async create(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    body: CreateLookAheadItem,
  ): Promise<LookAheadItem> {
    assertDates(body.plannedStart, body.plannedFinish);
    if ((await this.deps.items.count(tx, projectId)) >= MAX_LOOK_AHEAD_ITEMS) {
      throw new RequestValidationError([{ path: 'activityId', message: 'TOO_BIG' }]);
    }
    const leaves = leafIdsOf(await this.deps.reads.nodes(tx, projectId));
    if (!leaves.includes(body.activityId)) {
      throw new ProgressCommandError(
        'referenceInvalid',
        'An activity is not a leaf of the project.',
      );
    }
    const { activityId, ...fields } = body;
    const id = await this.deps.items.insert(tx, {
      ...fields,
      wbsNodeId: activityId,
      tenantId: caller.tenantId,
      projectId,
      createdBy: caller.userId,
    });
    return this.settle(tx, caller, projectId, id, 'progress.look_ahead_create');
  }

  async update(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    body: UpdateLookAheadItem,
    expectedRowVersion: number,
  ): Promise<LookAheadItem> {
    const stored = await this.deps.items.forUpdate(tx, projectId, id);
    if (stored === null) {
      throw new ProgressCommandError('notFound', 'The look-ahead item was not found.');
    }
    assertRowVersionMatches(expectedRowVersion, stored.rowVersion);
    assertDates(
      body.plannedStart ?? stored.plannedStart,
      body.plannedFinish ?? stored.plannedFinish,
    );
    await this.deps.items.update(tx, id, body);
    return this.settle(tx, caller, projectId, id, 'progress.look_ahead_update');
  }

  private async settle(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    action: string,
  ): Promise<LookAheadItem> {
    const stored = await this.deps.items.forUpdate(tx, projectId, id);
    if (stored === null) throw new Error('A look-ahead item that was just written is gone.');
    const item = toLookAheadItem(stored);
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'look_ahead_item',
      recordId: id,
      after: {
        projectId,
        activityId: item.activityId,
        plannedStart: item.plannedStart,
        plannedFinish: item.plannedFinish,
        status: item.status,
        readiness: item.readiness,
      },
    });
    return item;
  }
}

function assertDates(start: string, finish: string): void {
  if (finish < start) {
    throw new RequestValidationError([{ path: 'plannedFinish', message: 'TOO_SMALL' }]);
  }
}
