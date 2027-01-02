import type { ActorOfStep, StepState } from '../domain/state.js';
import { sql } from 'drizzle-orm';
import { isUniqueViolation } from '../../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { WORKFLOW_RULES, WorkflowRuleError } from '../domain/errors.js';
import type { WorkflowState } from '../domain/state.js';
import {
  asNumber,
  assertChanged,
  linkFromRow,
  refFromRow,
  type Row,
  toDecision,
  toInstance,
  toStep,
  toTimer,
} from './row-mappers.js';
import { insertDecision, insertStep, insertTimer } from './row-writers.js';
import { insertRow, jsonb, updateVersionedRow } from './sql.js';
import { assertClassKey, type ClassKey, TABLE_FAMILIES } from './tables.js';

/** The scope a timer carries so the tick can run it under the same class policies as its creator. */
export interface TimerScope {
  readonly partyOrgId: string;
  readonly participantId: string;
}

export interface InstanceRef {
  readonly key: ClassKey;
  readonly id: string;
  /** The record the instance runs on: the service locks it first (D8) before it locks the instance. */
  readonly recordType: string;
  readonly recordId: string;
}

/** One link of a record's chain of instances. */
export interface InstanceLink extends InstanceRef {
  readonly status: WorkflowState['status'];
  readonly previousInstanceId: string | null;
  readonly templateKey: string;
  readonly submitterIds: readonly string[];
}

export interface LoadedInstance {
  readonly key: ClassKey;
  readonly state: WorkflowState;
}

/** One reassignment of a step, as the step keeps it. */
export interface ReassignmentEntry {
  readonly at: string;
  readonly by: string;
  readonly organisationId: string;
  /** Free text: never in a log, an event or an audit payload. */
  readonly reason: string;
  readonly from: readonly string[];
  readonly to: readonly string[];
}

/** The instance row is locked by another transaction and the caller asked not to wait (the timer tick). */
export class InstanceBusyError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super('The workflow instance is locked by another transaction.', options);
    this.name = 'InstanceBusyError';
  }
}

const LOCK_NOT_AVAILABLE = '55P03';

/**
 * The chain indexes of an instance table and what losing a race on each means to the caller. The
 * service checks first; these catch two starts that both passed the checks.
 */
const CHAIN_CONFLICTS = [
  [
    'record_open_uq',
    WORKFLOW_RULES.instanceAlreadyOpen,
    'The record already has an open workflow.',
  ],
  [
    'record_first_uq',
    WORKFLOW_RULES.previousInstanceRequired,
    'The record has an earlier workflow; name it as the previous instance.',
  ],
  [
    'previous_uq',
    WORKFLOW_RULES.previousInstanceAlreadyFollowed,
    'The previous instance already has a successor.',
  ],
] as const;

async function insertInstance(
  tx: TenantTransaction,
  table: string,
  values: Parameters<typeof insertRow>[2],
): Promise<void> {
  try {
    await insertRow(tx, table, values);
  } catch (error) {
    for (const [index, rule, message] of CHAIN_CONFLICTS) {
      if (isUniqueViolation(error, `${table}_${index}`)) {
        throw new WorkflowRuleError(rule, message, {}, { cause: error });
      }
    }
    throw error;
  }
}

/**
 * Reads and writes one workflow instance and its steps, decisions and timers (ADR-0014 D8).
 *
 * The caller owns the transaction and has bound the party scope (`withScope`), so every statement
 * here runs under the class policies of the instance's table family: a caller who may not see an
 * instance cannot load, lock or change it. Locks are taken in the D8 order inside `loadForUpdate`:
 * the instance row, then its timers (by id). Every write checks `row_version`, so even a path that
 * skipped the lock could not overwrite a concurrent change silently.
 */
export class InstanceRepository {
  /** Every instance of a record the caller may see, through the view that unions the three families. */
  async listByRecord(
    tx: TenantTransaction,
    recordType: string,
    recordId: string,
  ): Promise<readonly InstanceLink[]> {
    const result = await tx.execute<Row>(sql`
      select instance_class, id, contract_id, record_type, record_id, status, previous_instance_id,
             template_key, submitter_ids
        from workflow_instance_all
       where record_type = ${recordType} and record_id = ${recordId}
    `);
    return result.rows.map(linkFromRow);
  }

  async findById(tx: TenantTransaction, instanceId: string): Promise<InstanceRef | null> {
    const result = await tx.execute<Row>(sql`
      select instance_class, id, contract_id, record_type, record_id from workflow_instance_all where id = ${instanceId}
    `);
    return refFromRow(result.rows[0]);
  }

  /** The instance a step of this project belongs to, as far as the caller's row security shows it. */
  async findInstanceIdByStep(
    tx: TenantTransaction,
    projectId: string,
    stepId: string,
  ): Promise<string | null> {
    const result = await tx.execute<{ instance_id: string }>(sql`
      select instance_id from workflow_step_all where id = ${stepId} and project_id = ${projectId}
    `);
    return result.rows[0]?.instance_id ?? null;
  }

  /**
   * Who made this instance and the ones before it: every submitter, and who decided which step,
   * for the instance that follows.
   */
  async actorsOf(tx: TenantTransaction, ref: InstanceRef): Promise<readonly ActorOfStep[]> {
    const family = TABLE_FAMILIES[ref.key.recordClass];
    const result = await tx.execute<Row>(sql`
      select prior ->> 'stepKey' as step_key, prior ->> 'actorId' as actor_id
        from ${sql.identifier(family.instance)} as instance,
             jsonb_array_elements(instance.prior_actors) as prior
       where instance.id = ${ref.id}
      union
      select null, submitter
        from ${sql.identifier(family.instance)} as instance,
             jsonb_array_elements_text(instance.submitter_ids) as submitter
       where instance.id = ${ref.id}
      union
      select step_key, actor_id::text
        from ${sql.identifier(family.decision)}
       where instance_id = ${ref.id} and actor_id is not null
      order by step_key, actor_id
    `);
    return result.rows.map((row) => ({
      stepKey: row['step_key'] as string | null,
      actorId: row['actor_id'] as string,
    }));
  }

  /**
   * A step of any cycle of the instance, with the template version its cycle ran on, or null. A
   * loaded state holds the current cycle only.
   */
  async findStep(
    tx: TenantTransaction,
    ref: InstanceRef,
    stepId: string,
  ): Promise<{ readonly step: StepState; readonly templateVersion: number } | null> {
    const family = TABLE_FAMILIES[ref.key.recordClass];
    const result = await tx.execute<Row>(sql`
      select * from ${sql.identifier(family.step)} where id = ${stepId} and instance_id = ${ref.id}
    `);
    const row = result.rows[0];
    return row === undefined
      ? null
      : { step: toStep(row), templateVersion: Number(row['template_version']) };
  }

  /** Every step of every cycle of the instance, each with the template its cycle ran on. */
  async listSteps(
    tx: TenantTransaction,
    ref: InstanceRef,
  ): Promise<
    readonly {
      readonly step: StepState;
      readonly templateKey: string;
      readonly templateVersion: number;
    }[]
  > {
    const family = TABLE_FAMILIES[ref.key.recordClass];
    const result = await tx.execute<Row>(sql`
      select step.*, instance.template_key
        from ${sql.identifier(family.step)} as step
        join ${sql.identifier(family.instance)} as instance on instance.id = step.instance_id
       where step.instance_id = ${ref.id}
    `);
    return result.rows.map((row) => ({
      step: toStep(row),
      templateKey: String(row['template_key']),
      templateVersion: Number(row['template_version']),
    }));
  }

  /** Adds to the step's own history. The row is already locked through its instance. */
  async appendReassignment(
    tx: TenantTransaction,
    key: ClassKey,
    stepId: string,
    entry: ReassignmentEntry,
  ): Promise<void> {
    const family = TABLE_FAMILIES[key.recordClass];
    const result = await tx.execute(sql`
      update ${sql.identifier(family.step)}
         set reassignments = reassignments || ${jsonb([entry])}
       where id = ${stepId}
    `);
    assertChanged((result.rowCount ?? 0) === 1, 'step');
  }

  /** A consistent read without locks, for queries that do not change the instance. */
  load(tx: TenantTransaction, ref: InstanceRef): Promise<LoadedInstance> {
    return this.read(tx, ref, 'none');
  }

  /**
   * Locks the instance row, then its timers (D8). `wait: false` raises `InstanceBusyError` instead
   * of queueing. That attempt runs in a savepoint: a refused lock is a failed statement, and
   * without one a caller that carries on would have its whole transaction rolled back. Locks taken
   * inside a released savepoint are kept until the transaction ends.
   */
  loadForUpdate(
    tx: TenantTransaction,
    ref: InstanceRef,
    options: { readonly wait: boolean },
  ): Promise<LoadedInstance> {
    return options.wait
      ? this.read(tx, ref, 'wait')
      : tx.transaction((savepoint) => this.read(savepoint, ref, 'nowait'));
  }

  private async read(
    tx: TenantTransaction,
    ref: InstanceRef,
    mode: 'none' | 'wait' | 'nowait',
  ): Promise<LoadedInstance> {
    const family = TABLE_FAMILIES[ref.key.recordClass];
    const lock =
      mode === 'none' ? sql`` : mode === 'wait' ? sql`for update` : sql`for update nowait`;
    let instanceRows: Row[];
    try {
      instanceRows = (
        await tx.execute<Row>(
          sql`select * from ${sql.identifier(family.instance)} where id = ${ref.id} ${lock}`,
        )
      ).rows;
    } catch (error) {
      if (
        (error as { code?: string }).code === LOCK_NOT_AVAILABLE ||
        (error as { cause?: { code?: string } }).cause?.code === LOCK_NOT_AVAILABLE
      ) {
        throw new InstanceBusyError({ cause: error });
      }
      throw error;
    }
    const instance = instanceRows[0];
    if (instance === undefined) {
      throw new WorkflowRuleError(WORKFLOW_RULES.notFound, 'The workflow instance was not found.');
    }
    const stepRows = (
      await tx.execute<Row>(sql`
        select * from ${sql.identifier(family.step)}
         where instance_id = ${ref.id} and cycle = ${asNumber(instance['cycle'])}
         order by stage_index, step_key
      `)
    ).rows;
    const stepIds = stepRows.map((row) => row['id'] as string);
    const timerRows =
      stepIds.length === 0
        ? []
        : (
            await tx.execute<Row>(sql`
              select * from ${sql.identifier(family.timer)}
               where step_id in (${sql.join(
                 stepIds.map((id) => sql`${id}`),
                 sql`, `,
               )})
               order by id
               ${lock}
            `)
          ).rows;
    const decisionRows = (
      await tx.execute<Row>(sql`
        select * from ${sql.identifier(family.decision)}
         where instance_id = ${ref.id} order by decided_at, id
      `)
    ).rows;
    return {
      key: ref.key,
      state: toInstance(
        instance,
        stepRows.map(toStep),
        decisionRows.map(toDecision),
        timerRows.map(toTimer),
      ),
    };
  }

  /** Inserts a new instance with its first cycle's steps and timers. */
  async create(
    tx: TenantTransaction,
    key: ClassKey,
    state: WorkflowState,
    scope: TimerScope,
  ): Promise<void> {
    assertClassKey(key);
    const family = TABLE_FAMILIES[key.recordClass];
    await insertInstance(tx, family.instance, {
      id: state.id,
      tenant_id: state.tenantId,
      project_id: state.projectId,
      record_type: state.recordType,
      record_id: state.recordId,
      template_key: state.templateKey,
      template_version: state.templateVersion,
      cycle: state.cycle,
      status: state.status,
      close_outcome: state.closeOutcome,
      decisive_outcome: state.decisiveOutcome,
      closed_by: state.closedBy,
      close_reason_code: state.closeReasonCode,
      submitter_id: state.submitterId,
      submitter_organisation_id: state.submitterOrganisationId,
      submitter_ids: jsonb(state.submitterIds),
      prior_actors: jsonb(state.priorActors),
      facts_public: jsonb(state.factsPublic),
      plan: jsonb(state.plan),
      extra_constraints: jsonb(state.extraConstraints),
      deemed_provision: state.deemedProvision,
      row_version: state.rowVersion,
      previous_instance_id: state.previousInstanceId,
      ...(key.contractId === null ? {} : { contract_id: key.contractId }),
    });
    for (const step of state.steps) {
      await insertStep(tx, key, state, step);
    }
    for (const timer of state.timers) {
      await insertTimer(tx, key, state, timer, scope);
    }
  }

  /**
   * Writes what a transition changed, comparing `before` with `after`: the instance row, each
   * new or changed step, each new decision, each new or changed timer. A row whose version moved
   * under the caller raises STALE_VERSION instead of being overwritten.
   */
  async save(
    tx: TenantTransaction,
    key: ClassKey,
    before: WorkflowState,
    after: WorkflowState,
    /** Null for a transition that cannot create a timer. */
    scope: TimerScope | null,
    at: Date,
  ): Promise<void> {
    const family = TABLE_FAMILIES[key.recordClass];
    const stepsBefore = new Map(before.steps.map((step) => [step.id, step]));
    for (const step of after.steps) {
      const previous = stepsBefore.get(step.id);
      if (previous === undefined) {
        await insertStep(tx, key, after, step);
      } else if (previous.rowVersion !== step.rowVersion) {
        const changed = await updateVersionedRow(
          tx,
          family.step,
          { tenantId: after.tenantId, id: step.id, expectedVersion: previous.rowVersion },
          {
            status: step.status,
            candidates: jsonb(step.candidates),
            opened_at: step.openedAt,
            due_at: step.dueAt,
            outcome: step.outcome,
            decided_by: step.decidedBy,
            decided_at: step.decidedAt,
            reminders_fired: step.remindersFired,
            breach_level: step.breachLevel,
            deemed_withheld_at: step.deemedWithheldAt,
            row_version: step.rowVersion,
            updated_at: at,
          },
        );
        assertChanged(changed, 'step');
      }
    }
    const decisionsBefore = new Set(before.decisions.map((decision) => decision.id));
    for (const decision of after.decisions) {
      if (!decisionsBefore.has(decision.id)) {
        await insertDecision(tx, key, after, decision);
      }
    }
    const timersBefore = new Map(before.timers.map((timer) => [timer.id, timer]));
    for (const timer of after.timers) {
      const previous = timersBefore.get(timer.id);
      if (previous === undefined) {
        if (scope === null) {
          throw new Error('A transition without a timer scope created a timer.');
        }
        await insertTimer(tx, key, after, timer, scope);
      } else if (previous.status !== timer.status) {
        await tx.execute(sql`
          update ${sql.identifier(family.timer)}
             set status = ${timer.status},
                 fired_at = ${timer.status === 'fired' ? at : null},
                 row_version = row_version + 1
           where tenant_id = ${after.tenantId} and id = ${timer.id} and status = ${previous.status}
        `);
      }
    }
    // Last: the database refuses a write to the children of an instance that is already closed.
    if (after.rowVersion !== before.rowVersion) {
      const changed = await updateVersionedRow(
        tx,
        family.instance,
        { tenantId: after.tenantId, id: after.id, expectedVersion: before.rowVersion },
        {
          template_version: after.templateVersion,
          cycle: after.cycle,
          status: after.status,
          close_outcome: after.closeOutcome,
          decisive_outcome: after.decisiveOutcome,
          closed_by: after.closedBy,
          close_reason_code: after.closeReasonCode,
          submitter_id: after.submitterId,
          submitter_organisation_id: after.submitterOrganisationId,
          submitter_ids: jsonb(after.submitterIds),
          facts_public: jsonb(after.factsPublic),
          plan: jsonb(after.plan),
          extra_constraints: jsonb(after.extraConstraints),
          deemed_provision: after.deemedProvision,
          row_version: after.rowVersion,
          updated_at: at,
        },
      );
      assertChanged(changed, 'instance');
    }
  }
}
