/**
 * What a subcontract variation gives the approval engine (ADR-0014). It is a commercial record of
 * its subcontract, so every step, comment and work item is class CON: no other company sees one.
 */
import type { SubcontractVariationStatus } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { AssigneeContext, Candidate, StepDefinition } from '../../platform/workflow/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordClassification,
  RecordPolicyAttributes,
  RecordRef,
  ReturnedEvent,
  StepHookContext,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import type { VariationReviewers } from '../approval/variation.reviewers.js';
import { variationForbidden, variationNotFound } from '../variation.errors.js';
import type { VariationRecords } from '../variation.records.js';
import { SUBCONTRACT_ASSESSMENT_STEP } from './subcontract.chain.js';
import * as repository from './subcontract.repository.js';
import type { StoredSubcontractVariation } from './subcontract.repository.js';

export class SubcontractVariationWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly reviewers: Pick<VariationReviewers, 'holding'>,
    private readonly records: Pick<VariationRecords, 'subcontractFollowed'>,
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    await this.current(tx, record.id, { lock: true });
  }

  async classify(tx: TenantTransaction, record: RecordRef): Promise<RecordClassification> {
    const row = await this.current(tx, record.id);
    return { recordClass: 'con', contractId: row.contractId };
  }

  /** The main contractor alone: the other side of a subcontract has no login (L-061). */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const row = await this.current(tx, record.id);
    if (row.raisedByOrgId !== actor.organisationId) throw variationNotFound();
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const row = await this.current(tx, record.id);
    return { confidential: false, ownerOrgId: row.raisedByOrgId };
  }

  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['subcontractVariationId'];
    if (step.key !== SUBCONTRACT_ASSESSMENT_STEP || typeof id !== 'string') return [];
    const row = await this.current(tx, id);
    return this.reviewers.holding(
      tx,
      {
        tenantId: row.tenantId,
        projectId: context.projectId,
        contractId: row.contractId,
        roles: ['employer'],
      },
      'variation:approve',
    );
  }

  /**
   * Nobody may assess what they wrote or sent. The record waits, says so on itself, and can be
   * recalled; the host may also reassign the step once another person is seated.
   */
  onUnassignable(): Promise<void> {
    return Promise.resolve();
  }

  async onStepOpened(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // Nothing is decided by a timer: only a person moves a variation.
    if (context.cause.kind !== 'person') throw variationForbidden();
    await this.move(tx, context.record, 'under_assessment');
  }

  async onReturned(tx: TenantTransaction, event: ReturnedEvent): Promise<void> {
    await this.move(tx, event.record, event.outcome === 'rejected' ? 'rejected' : 'returned');
  }

  /** A withdrawal and a recall are written by the request that asked for them. */
  async onClosed(tx: TenantTransaction, event: ClosedEvent): Promise<undefined> {
    if (event.outcome === 'withdrawn') return undefined;
    if (event.outcome !== 'approved' || event.closedBy !== 'user') throw variationForbidden();
    await this.move(tx, event.record, 'approved');
    return undefined;
  }

  private async move(
    tx: TenantTransaction,
    record: RecordRef,
    status: SubcontractVariationStatus,
  ): Promise<void> {
    const row = await this.current(tx, record.id);
    if (row.status === status) return;
    const stored = await repository.updateSubcontractVariation(tx, row, { status });
    if (stored === undefined) throw variationForbidden();
    await this.records.subcontractFollowed(tx, stored);
  }

  /** Row security shows the record to the parties of its subcontract only. */
  private async current(
    tx: TenantTransaction,
    id: string,
    options: { lock?: boolean } = {},
  ): Promise<StoredSubcontractVariation> {
    const row = await repository.findSubcontractVariationById(tx, id, options);
    if (row === undefined) throw variationNotFound();
    return row;
  }
}
