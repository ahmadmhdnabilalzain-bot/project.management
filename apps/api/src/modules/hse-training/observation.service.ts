import { randomUUID } from 'node:crypto';
import type { Permission } from '@pm/policy';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { RequestPrincipal } from '../../platform/authz/index.js';
import { forbidden } from '../../platform/authz/authz-errors.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../platform/grants/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import type {
  AssignObservationRequest,
  EditObservationRequest,
  Observation,
  RaiseObservationRequest,
  SendBackRequest,
} from './observation.contract.js';
import { findReachable, observationOf, type ObservationRow } from './observation.reading.js';
import { observationReporters, observations } from './observation.schema.js';
import { dueAt, requireAssignee, requireParty, requirePhoto } from './observation.rules.js';
import { may, placePath } from './observation.visibility.js';
import { refusedAsTrainingError, TrainingError } from './training.errors.js';
import { requireDeployed } from './training.shared.js';
import { OBSERVATION_RECORD_TYPE, REPORTER_RECORD_TYPE, TRAINING_SERIES } from './vocabulary.js';

export interface ObservationDependencies {
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly now?: () => Date;
}

/** One observation a command acts on. */
export interface Target {
  readonly principal: RequestPrincipal;
  readonly projectId: string;
  readonly observationId: string;
}

/** The commands of a safety observation (design 04 HSE core, section 3.5). */
export class ObservationService {
  constructor(private readonly deps: ObservationDependencies) {}

  async raiseIn(
    tx: TenantTransaction,
    principal: RequestPrincipal,
    projectId: string,
    { reportedForWorkerId, ...input }: RaiseObservationRequest,
  ): Promise<Observation> {
    await this.requirePlace(
      tx,
      principal,
      projectId,
      input.locationNodeId,
      'hse_observation:create',
    );
    const { formatted } = await this.deps.numbering.allocateNumber(tx, {
      projectId,
      series: TRAINING_SERIES.observation,
    });
    const [row] = await tx
      .insert(observations)
      .values({
        ...input,
        id: randomUUID(),
        tenantId: principal.tenantId,
        projectId,
        ownerOrgId: principal.orgId,
        raisedBy: principal.userId,
        ref: formatted,
        createdAt: this.now(),
      })
      .returning();
    if (row === undefined) throw new Error('An insert returned no observation row.');
    if (reportedForWorkerId !== undefined) {
      await this.addReporter(tx, principal, row, reportedForWorkerId);
    }
    await this.audit(tx, principal, 'observation.raised', row);
    return observationOf(row);
  }

  async editIn(
    tx: TenantTransaction,
    target: Target,
    input: EditObservationRequest,
    expected: number,
  ): Promise<Observation> {
    const { principal, projectId } = target;
    const row = await this.lock(tx, target, 'hse_observation:edit');
    if (row.ownerOrgId !== principal.orgId) throw forbidden();
    assertRowVersionMatches(expected, row.rowVersion);
    if (row.status !== 'open') throw new TrainingError('OBSERVATION_NOT_OPEN');
    if (input.locationNodeId !== undefined) {
      await this.requirePlace(
        tx,
        principal,
        projectId,
        input.locationNodeId,
        'hse_observation:edit',
      );
    }
    // A field left out of the request is absent, never present and undefined.
    const change = Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== undefined),
    ) as Partial<typeof observations.$inferInsert>;
    const after = await refusedAsTrainingError(() => this.write(tx, row, change));
    await this.audit(tx, principal, 'observation.edited', after);
    return observationOf(after);
  }

  /** While nobody has it, any company within reach may; afterwards the raiser or the assignee. */
  async assignIn(
    tx: TenantTransaction,
    target: Target,
    input: AssignObservationRequest,
  ): Promise<Observation> {
    const { principal, projectId } = target;
    const row = await this.lock(tx, target, 'hse_observation:assign');
    if (row.status !== 'open' && row.status !== 'assigned') {
      throw new TrainingError('OBSERVATION_NOT_OPEN');
    }
    if (row.status === 'assigned') requireParty(principal, row);
    await requireAssignee(tx, projectId, input);
    const now = this.now();
    const after = await this.write(tx, row, {
      assigneeOrgId: input.assigneeOrgId,
      assigneeUserId: input.assigneeUserId,
      actionText: input.actionText,
      assignedAt: now,
      dueAt: dueAt(row, input.dueAt, now),
      status: 'assigned',
    });
    await this.audit(tx, principal, 'observation.assigned', after);
    return observationOf(after);
  }

  async doneIn(tx: TenantTransaction, target: Target): Promise<Observation> {
    const { principal } = target;
    const row = await this.lock(tx, target, 'hse_observation:edit');
    if (row.status !== 'assigned') throw new TrainingError('OBSERVATION_NOT_ASSIGNED');
    if (
      row.assigneeOrgId !== principal.orgId ||
      (row.assigneeUserId !== null && row.assigneeUserId !== principal.userId)
    ) {
      throw forbidden();
    }
    await requirePhoto(tx, principal, row);
    const after = await this.write(tx, row, {
      status: 'action_done',
      doneBy: principal.userId,
      doneAt: this.now(),
    });
    await this.audit(tx, principal, 'observation.done', after);
    return observationOf(after);
  }

  async closeIn(tx: TenantTransaction, target: Target): Promise<Observation> {
    const row = await this.lockForVerdict(tx, target);
    const after = await this.write(tx, row, {
      status: 'closed',
      closedBy: target.principal.userId,
      closedAt: this.now(),
    });
    await this.audit(tx, target.principal, 'observation.closed', after);
    return observationOf(after);
  }

  /** The closure is refused: the assignee acts again, and shows a new photo. */
  async sendBackIn(
    tx: TenantTransaction,
    target: Target,
    { reason }: SendBackRequest,
  ): Promise<Observation> {
    const row = await this.lockForVerdict(tx, target);
    const after = await this.write(tx, row, {
      status: 'assigned',
      doneBy: null,
      doneAt: null,
      assignedAt: this.now(),
      sentBackReason: reason,
    });
    await this.audit(tx, target.principal, 'observation.sent_back', after);
    return observationOf(after);
  }

  private async lockForVerdict(tx: TenantTransaction, target: Target): Promise<ObservationRow> {
    const { principal } = target;
    const row = await this.lock(tx, target, 'hse_observation:close');
    if (row.status !== 'action_done') throw new TrainingError('OBSERVATION_NOT_DONE');
    requireParty(principal, row);
    // A person does not close their own corrective action.
    if (row.doneBy === principal.userId || row.assigneeUserId === principal.userId) {
      throw forbidden();
    }
    return row;
  }

  /** Locks the row, and refuses a role that does not allow the action where it sits. */
  private async lock(
    tx: TenantTransaction,
    { principal, projectId, observationId }: Target,
    permission: Permission,
  ): Promise<ObservationRow> {
    const row = await findReachable(tx, principal, projectId, observationId, { lock: true });
    const path = await placePath(tx, projectId, row.locationNodeId);
    if (path === undefined || !may(principal, projectId, permission, path)) throw forbidden();
    return row;
  }

  private async requirePlace(
    tx: TenantTransaction,
    principal: RequestPrincipal,
    projectId: string,
    locationNodeId: string,
    permission: Permission,
  ): Promise<void> {
    const path = await placePath(tx, projectId, locationNodeId);
    if (path === undefined) throw new TrainingError('LOCATION_UNKNOWN');
    if (!may(principal, projectId, permission, path)) throw forbidden();
  }

  private async addReporter(
    tx: TenantTransaction,
    principal: RequestPrincipal,
    row: ObservationRow,
    workerId: string,
  ): Promise<void> {
    const today = dubaiDateOf(this.now());
    const deployed = await requireDeployed(tx, row.projectId, today, [workerId]);
    const id = randomUUID();
    // No RETURNING: the row is not readable before its originator grant.
    await tx.insert(observationReporters).values({
      id,
      tenantId: row.tenantId,
      projectId: row.projectId,
      ownerOrgId: principal.orgId,
      observationId: row.id,
      workerId,
      employerOrgId: deployed.get(workerId)?.employerOrgId ?? principal.orgId,
    });
    await this.deps.grants.grant(tx, principal, {
      recordType: REPORTER_RECORD_TYPE,
      recordId: id,
      orgId: principal.orgId,
      grantRole: 'originator',
    });
  }

  private async write(
    tx: TenantTransaction,
    row: ObservationRow,
    change: Partial<typeof observations.$inferInsert>,
  ): Promise<ObservationRow> {
    const [after] = await tx
      .update(observations)
      .set({ ...change, rowVersion: row.rowVersion + 1 })
      .where(eq(observations.id, row.id))
      .returning();
    if (after === undefined) throw new Error('An update returned no observation row.');
    return after;
  }

  private async audit(
    tx: TenantTransaction,
    principal: RequestPrincipal,
    action: string,
    row: ObservationRow,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: OBSERVATION_RECORD_TYPE,
      recordId: row.id,
      // Identifiers and states only: free text is never copied into the audit.
      after: { status: row.status, rowVersion: row.rowVersion },
    });
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }
}
