/** What a snag gives the approval engine (ADR-0014): who takes each step, and what it changes. */
import type { SnagStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  StepHookContext,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import type { AssigneeContext, Candidate, StepDefinition } from '../../platform/workflow/index.js';
import type { InspectionReviewers } from '../inspections/inspection.reviewers.js';
import { mayOnSnag } from './snag.access.js';
import { noChecker, proofRequired, snagForbidden, snagNotFound } from './snag.errors.js';
import { SNAG_RECORD_TYPE, type SnagRepository, type StoredSnag } from './snag.repository.js';

/** What a passed step makes of the snag, and the state it must be in. */
const STEPS: Readonly<
  Record<
    string,
    { readonly from: SnagStatus; readonly to: SnagStatus; readonly permission: Permission }
  >
> = {
  rectify: { from: 'assigned', to: 'rectified', permission: 'snag:fix' },
  verify: { from: 'rectified', to: 'verified', permission: 'snag:verify' },
  accept: { from: 'verified', to: 'accepted', permission: 'snag:close' },
};

const nextStep = (status: string): string =>
  Object.keys(STEPS).find((key) => STEPS[key]?.from === status) ?? 'rectify';

export class SnagWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly repository: SnagRepository,
    private readonly reviewers: Pick<InspectionReviewers, 'seated' | 'consultant'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: Clock,
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await this.repository.find(tx, record.id, { lock: true })) === null) throw snagNotFound();
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The companies that act on the snag reach its workflow; nobody else. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const snag = await this.current(tx, record.id);
    const consultant = await this.reviewers.consultant(tx, snag.projectId);
    const parties = [snag.checkerOrgId, snag.fixingOrgId, consultant];
    if (!parties.includes(actor.organisationId)) throw snagNotFound();
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const snag = await this.current(tx, record.id);
    const acting = await this.organisationFor(tx, nextStep(snag.status), snag);
    return {
      confidential: false,
      // The company whose turn it is: a contractor's rights reach its own company's work.
      ownerOrgId: acting ?? snag.ownerOrgId,
      discipline: snag.disciplineCode,
      ...(snag.locationPath === null ? {} : { locationPath: snag.locationPath }),
    };
  }

  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['snagId'];
    const rule = STEPS[step.key];
    if (typeof id !== 'string' || rule === undefined) return [];
    const snag = await this.current(tx, id);
    const { projectId } = context;
    const organisationId = await this.organisationFor(tx, step.key, snag);
    if (organisationId === null) return [];
    const users = await this.reviewers.seated(
      tx,
      { tenantId: snag.tenantId, projectId, organisationId },
      (principal) => mayOnSnag(principal, projectId, rule.permission, snag),
    );
    return users.map((userId) => ({ userId, organisationId }));
  }

  /** A step nobody can take would never open: the act that leads to it is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noChecker());
  }

  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    const rule = STEPS[context.step.key];
    // No deadline and no system ever passes a repair for a person.
    if (context.cause.kind !== 'person' || rule === undefined) throw snagForbidden();
    const { outcome } = context.step;
    if (outcome !== 'approved' && outcome !== 'revise_and_resubmit') throw snagForbidden();
    const snag = await this.current(tx, context.record.id);
    if (snag.status !== rule.from) throw snagForbidden();
    const { userId } = context.cause;
    const at = this.clock.now();
    const passed = outcome === 'approved';
    if (context.step.key === 'rectify') await this.assertProof(tx, snag);
    const to: SnagStatus = passed ? rule.to : 'open';
    await this.repository.update(tx, snag.id, {
      status: to,
      ...(passed ? { [`${rule.to}At`]: at } : { rectifiedAt: null, verifiedAt: null }),
      updatedBy: userId,
      updatedAt: at,
    });
    await this.repository.addHistory(tx, snag, {
      from: rule.from,
      to,
      at,
      byUser: userId,
      // What the decider wrote: above all, why the repair came back.
      comment: context.decisions.at(-1)?.comment ?? null,
    });
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: passed ? `snag.${rule.to}` : 'snag.returned',
      recordType: SNAG_RECORD_TYPE,
      recordId: snag.id,
      after: { status: to },
    });
  }

  /** Everything a close of a step means was written with the decision. */
  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async assertProof(tx: TenantTransaction, snag: StoredSnag): Promise<void> {
    const { fixingOrgId, assignedAt } = snag;
    const proven =
      fixingOrgId !== null &&
      assignedAt !== null &&
      (await this.repository.hasPhotoSince(tx, snag, fixingOrgId, assignedAt));
    if (!proven) throw proofRequired();
  }

  private organisationFor(
    tx: TenantTransaction,
    stepKey: string,
    snag: StoredSnag,
  ): Promise<string | null> {
    if (stepKey === 'rectify') return Promise.resolve(snag.fixingOrgId);
    if (stepKey === 'verify') return Promise.resolve(snag.checkerOrgId);
    return this.reviewers.consultant(tx, snag.projectId);
  }

  private async current(tx: TenantTransaction, id: string): Promise<StoredSnag> {
    const snag = await this.repository.find(tx, id);
    if (snag === null) throw snagNotFound();
    return snag;
  }
}
