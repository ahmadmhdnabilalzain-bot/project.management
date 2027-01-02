/** What a request for a new due date gives the approval engine (ADR-0014): the reviewer decides. */
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import { eq } from 'drizzle-orm';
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
import { handoverForbidden, handoverNotFound, noReviewer } from '../handover.errors.js';
import { ProjectCompanies } from '../handover.parties.js';
import { CLOSEOUT_DUE_REQUEST_RECORD_TYPE, closeoutItem } from '../persistence/schema.js';
import type { CloseoutDeciders } from './closeout-deciders.js';
import { noteDecision } from './closeout-decision.audit.js';
import {
  closeDueRequest,
  findDueRequest,
  type StoredDueRequest,
} from './closeout-due-request.repository.js';

export class CloseoutDueRequestWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly deciders: CloseoutDeciders,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: Clock,
  ) {}

  /** The item's row serialises a request with submissions and reviews of the same item. */
  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    const request = await this.request(tx, record.id);
    await repository.findItem(tx, request.itemId, { lock: true });
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** Who asked, whose item it is, and who decides. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const { request, item } = await this.read(tx, record.id);
    if ([request.requestedOrgId, item.ownerOrgId].includes(actor.organisationId)) return;
    const companies = await ProjectCompanies.of(tx, item.projectId);
    if (companies.reviewerFor(item.reviewerOrgId, item.disciplineCode) !== actor.organisationId) {
      throw handoverNotFound();
    }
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
    const id = context.factsPublic['requestId'];
    if (typeof id !== 'string') return [];
    const { item } = await this.read(tx, id);
    const companies = await ProjectCompanies.of(tx, context.projectId);
    const organisationId = companies.reviewerFor(item.reviewerOrgId, item.disciplineCode);
    if (organisationId === null) return [];
    const users = await this.deciders.of(tx, {
      tenantId: item.tenantId,
      projectId: context.projectId,
      organisationId,
      permission: 'closeout:review',
      record: item,
    });
    return users.map((userId) => ({ userId, organisationId }));
  }

  onUnassignable(): Promise<void> {
    return Promise.reject(noReviewer());
  }

  /** The date, its history and the request are written in the decision's own transaction. */
  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // A deemed or system outcome never moves a date.
    if (context.cause.kind !== 'person') throw handoverForbidden();
    const result = context.step.outcome;
    if (result !== 'approved' && result !== 'rejected') throw handoverForbidden();
    const { request, item } = await this.read(tx, context.record.id);
    const companies = await ProjectCompanies.of(tx, item.projectId);
    const { organisationId, userId } = context.cause;
    if (companies.reviewerFor(item.reviewerOrgId, item.disciplineCode) !== organisationId)
      throw handoverForbidden();
    const at = this.clock.now();
    await closeDueRequest(tx, request.id, result, at);
    if (result === 'approved') {
      if (!isEditable(item.status)) throw handoverForbidden();
      await tx
        .update(closeoutItem)
        .set({ dueOn: request.dueOn, updatedBy: userId, updatedAt: at })
        .where(eq(closeoutItem.id, item.id));
      const decider = { userId, orgId: organisationId, tenantId: item.tenantId };
      await repository.recordDueMove(
        tx,
        { principal: decider, projectId: item.projectId },
        item,
        request.dueOn,
        at,
      );
    }
    await noteDecision(this.audit, tx, context.cause, {
      action:
        result === 'approved' ? 'closeout_item.due_date_moved' : 'closeout_item.due_date_refused',
      record: { type: CLOSEOUT_DUE_REQUEST_RECORD_TYPE, id: request.id },
      detail: { projectId: item.projectId, itemId: item.id },
    });
  }

  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async request(tx: TenantTransaction, id: string): Promise<StoredDueRequest> {
    const request = await findDueRequest(tx, id);
    if (request === undefined) throw handoverNotFound();
    return request;
  }

  private async read(tx: TenantTransaction, id: string) {
    const request = await this.request(tx, id);
    const item = await repository.findItem(tx, request.itemId);
    if (item === undefined) throw handoverNotFound();
    return { request, item };
  }
}
