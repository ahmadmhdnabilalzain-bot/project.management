/** What issued minutes give the approval engine (ADR-0014). The chair company's record. */
import type { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../../platform/events/clock.js';
import type {
  AssigneeContext,
  Candidate,
  StepDefinition,
} from '../../../platform/workflow/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  StepHookContext,
  WorkflowModulePort,
} from '../../../platform/workflow/ports.js';
import {
  MeetingStateError,
  NotMinutesIssuerError,
  ProjectNotFoundError,
} from '../../site.errors.js';
import { CommentsOpenError } from '../comments/comment.errors.js';
import type { CommentsRepository } from '../comments/comments.repository.js';
import type { MinutesRepository, MinutesRow } from '../minutes.repository.js';
import type { MinutesApprovers } from './minutes-approvers.js';

export class MinutesWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly minutes: MinutesRepository,
    private readonly approvers: Pick<MinutesApprovers, 'of'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: Clock,
    private readonly comments: Pick<CommentsRepository, 'lockMinutes' | 'hasOpen'>,
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    await this.comments.lockMinutes(tx, record.id);
    await this.current(tx, record.id, { lock: true });
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The approval is the chair company's own business: nobody else reaches it. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const row = await this.current(tx, record.id);
    if (row.ownerOrgId !== actor.organisationId) throw new ProjectNotFoundError();
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const row = await this.current(tx, record.id);
    return {
      confidential: false,
      ownerOrgId: row.ownerOrgId,
      resourceType: 'meeting',
      dimensions: 'none',
    };
  }

  async resolve(
    tx: TenantTransaction,
    _step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const row = await this.factsRow(tx, context);
    if (row === undefined) return [];
    const users = await this.approvers.of(tx, {
      tenantId: row.tenantId,
      projectId: context.projectId,
      organisationId: row.ownerOrgId,
    });
    return users
      .filter((userId) => userId !== row.issuedBy)
      .map((userId) => ({ userId, organisationId: row.ownerOrgId }));
  }

  /** A step nobody can take is still the chair company's: its administrator reassigns it. */
  async organisationOf(
    tx: TenantTransaction,
    _step: StepDefinition,
    context: AssigneeContext,
  ): Promise<string | null> {
    return (await this.factsRow(tx, context))?.ownerOrgId ?? null;
  }

  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // Deemed acceptance is not built: only a person approves.
    if (context.cause.kind !== 'person') throw new NotMinutesIssuerError();
    const { userId } = context.cause;
    const row = await this.current(tx, context.record.id, { lock: true });
    if (userId === row.issuedBy) throw new NotMinutesIssuerError();
    if (await this.comments.hasOpen(tx, row.id)) throw new CommentsOpenError();
    const names = await this.minutes.personNames(tx, [userId]);
    const approved = await this.minutes.approve(tx, row.id, {
      approvedAt: this.clock.now(),
      approvedBy: userId,
      approvedByName: names.get(userId) ?? '',
    });
    if (!approved) throw new MeetingStateError('The minutes are approved already.');
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: 'minutes.approved',
      recordType: 'meeting_minutes',
      recordId: row.id,
      after: { status: 'approved' },
    });
  }

  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async factsRow(
    tx: TenantTransaction,
    context: AssigneeContext,
  ): Promise<MinutesRow | undefined> {
    const id = context.factsPublic['minutesId'];
    return typeof id === 'string' ? this.current(tx, id) : undefined;
  }

  private async current(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<MinutesRow> {
    const row = await this.minutes.find(tx, id, options);
    if (row === undefined) throw new ProjectNotFoundError();
    return row;
  }
}
