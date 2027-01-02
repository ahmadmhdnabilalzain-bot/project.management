/** What a waiver gives the approval engine (ADR-0014): the employer approves or rejects it. */
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { AssigneeContext, Candidate, StepDefinition } from '../../platform/workflow/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  StepHookContext,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import * as repository from '../closeout-item.repository.js';
import { isEditable } from '../domain/item-rules.js';
import { handoverForbidden, handoverNotFound, noApprover } from '../handover.errors.js';
import { ProjectCompanies } from '../handover.parties.js';
import { CLOSEOUT_WAIVER_RECORD_TYPE, closeoutItem } from '../persistence/schema.js';
import type { CloseoutDeciders } from './closeout-deciders.js';
import { noteDecision } from './closeout-decision.audit.js';
import { closeWaiver, findWaiver, type StoredWaiver } from './closeout-waiver.repository.js';

export class CloseoutWaiverWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly deciders: CloseoutDeciders,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: Clock,
  ) {}

  /** The item's row serialises a waiver with submissions and reviews of the same item. */
  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    const waiver = await this.waiver(tx, record.id);
    await repository.findItem(tx, waiver.itemId, { lock: true });
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** Who asked, whose item it is, and the side that approves. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const { waiver, item } = await this.read(tx, record.id);
    if ([waiver.requestedOrgId, item.ownerOrgId].includes(actor.organisationId)) return;
    const companies = await ProjectCompanies.of(tx, item.projectId);
    if (!companies.mayApproveWaivers(actor.organisationId)) throw handoverNotFound();
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const { item } = await this.read(tx, record.id);
    return {
      confidential: false,
      ownerOrgId: item.ownerOrgId,
      ...(item.disciplineCode === null ? {} : { discipline: item.disciplineCode }),
    };
  }

  async resolve(
    tx: TenantTransaction,
    _step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['waiverId'];
    if (typeof id !== 'string') return [];
    const { item } = await this.read(tx, id);
    const companies = await ProjectCompanies.of(tx, context.projectId);
    const candidates: Candidate[] = [];
    for (const organisationId of companies.waiverApprovers()) {
      const users = await this.deciders.of(tx, {
        tenantId: item.tenantId,
        projectId: context.projectId,
        organisationId,
        permission: 'closeout:approve',
        record: item,
      });
      candidates.push(...users.map((userId) => ({ userId, organisationId })));
    }
    return candidates;
  }

  onUnassignable(): Promise<void> {
    return Promise.reject(noApprover());
  }

  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // A deemed or system outcome never waives an item.
    if (context.cause.kind !== 'person') throw handoverForbidden();
    const result = context.step.outcome;
    if (result !== 'approved' && result !== 'rejected') throw handoverForbidden();
    const { waiver, item } = await this.read(tx, context.record.id);
    const companies = await ProjectCompanies.of(tx, item.projectId);
    if (!companies.mayApproveWaivers(context.cause.organisationId)) throw handoverForbidden();
    const at = this.clock.now();
    await closeWaiver(tx, waiver.id, result, at);
    if (result === 'approved') {
      if (!isEditable(item.status)) throw handoverForbidden();
      await tx
        .update(closeoutItem)
        .set({
          status: 'waived',
          waiverId: waiver.id,
          updatedBy: context.cause.userId,
          updatedAt: at,
        })
        .where(eq(closeoutItem.id, item.id));
    }
    await noteDecision(this.audit, tx, context.cause, {
      action: result === 'approved' ? 'closeout_item.waived' : 'closeout_item.waiver_rejected',
      record: { type: CLOSEOUT_WAIVER_RECORD_TYPE, id: waiver.id },
      detail: { projectId: item.projectId, itemId: item.id },
    });
  }

  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async waiver(tx: TenantTransaction, id: string): Promise<StoredWaiver> {
    const waiver = await findWaiver(tx, id);
    if (waiver === undefined) throw handoverNotFound();
    return waiver;
  }

  private async read(tx: TenantTransaction, id: string) {
    const waiver = await this.waiver(tx, id);
    const item = await repository.findItem(tx, waiver.itemId);
    if (item === undefined) throw handoverNotFound();
    return { waiver, item };
  }
}
