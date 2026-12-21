import type pg from 'pg';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { TimerOutcome, WorkflowEngineService } from './workflow-engine.service.js';

export interface DueTimer {
  readonly timerId: string;
  readonly scope: RequestScope;
}

/**
 * Finds due timers across tenants with the dedicated read-only role `pm_timer` (ADR-0014 D4). The
 * pool must connect as that role: its single policy on `workflow_timer` shows only pending timers
 * whose time has come, and the role holds no privilege on any other table, so a bug in the tick
 * cannot read or change anything else. It only LISTS; every change is made later as `pm_app`
 * under the timer's own scope.
 */
export class DueTimerFinder {
  constructor(private readonly timerPool: pg.Pool) {}

  async findDue(limit: number): Promise<readonly DueTimer[]> {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new RangeError('findDue needs a positive whole limit.');
    }
    const result = await this.timerPool.query<{
      id: string;
      tenant_id: string;
      project_id: string;
      party_org_id: string;
      participant_id: string;
    }>(
      `select id, tenant_id, project_id, party_org_id, participant_id
         from workflow_timer
        where status = 'pending' and fire_at <= now()
        order by fire_at, id
        limit $1`,
      [limit],
    );
    return result.rows.map((row) => ({
      timerId: row.id,
      scope: {
        tenantId: row.tenant_id,
        projectId: row.project_id,
        partyOrgId: row.party_org_id,
        participantId: row.participant_id,
      },
    }));
  }
}

export interface ScopedRunner {
  withScope<T>(scope: RequestScope, fn: (transaction: TenantTransaction) => Promise<T>): Promise<T>;
}

export interface SweepResult {
  readonly timerId: string;
  readonly outcome: TimerOutcome;
}

/**
 * One pass of the tick: list the due timers, then fire each in its own transaction under its own
 * scope, so one bad timer never blocks the rest and a rolled-back timer stays pending for the next
 * pass. A failure is returned in the result list as `error`, never swallowed.
 */
export class TimerSweeper {
  constructor(
    private readonly finder: DueTimerFinder,
    private readonly runner: ScopedRunner,
    private readonly engine: WorkflowEngineService,
  ) {}

  async sweep(
    limit: number,
  ): Promise<readonly (SweepResult | { timerId: string; error: unknown })[]> {
    const due = await this.finder.findDue(limit);
    const results: (SweepResult | { timerId: string; error: unknown })[] = [];
    for (const { timerId, scope } of due) {
      try {
        const outcome = await this.runner.withScope(scope, (tx) =>
          this.engine.fireTimer(tx, timerId),
        );
        results.push({ timerId, outcome });
      } catch (error) {
        results.push({ timerId, error });
      }
    }
    return results;
  }
}
