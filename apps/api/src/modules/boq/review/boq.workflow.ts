/**
 * What a bill gives the approval engine (ADR-0014). The approval runs on the bill, which holds the
 * grants, and moves the one revision that is under review.
 */
import type { Permission } from '@pm/policy';
import { and, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import {
  type AssigneeContext,
  type Candidate,
  type StepDefinition,
  stepOutcomePermissions,
} from '../../platform/workflow/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  ReturnedEvent,
  StepHookContext,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import { boqNoReviewer, boqNotFound } from '../boq.errors.js';
import { BOQ_RECORD_TYPE, boqBill, boqRevision } from '../persistence/schema.js';
import { CONSULTANT_STEP, EMPLOYER_STEP } from './boq-chain.js';
import type { BoqReviewers } from './boq-reviewers.js';

/** The fact of the instance that names the company of each step. */
const COMPANY_FACT: Readonly<Record<string, string>> = {
  [CONSULTANT_STEP]: 'consultantOrg',
  [EMPLOYER_STEP]: 'employerOrg',
};

export class BoqWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly reviewers: Pick<BoqReviewers, 'eligible'>,
    private readonly grants: Pick<RecordGrantService, 'grantToOpenStep'>,
  ) {}

  /** The first lock of every path: the bill. A company that cannot read it gets 404. */
  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    const rows = await tx
      .select({ id: boqBill.id })
      .from(boqBill)
      .where(eq(boqBill.id, record.id))
      .for('update');
    if (rows.length === 0) throw boqNotFound();
  }

  classify(): Promise<{ readonly recordClass: 'grt'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'grt', contractId: null });
  }

  /** Row security already hides what the company holds no grant on. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    _actor: ActorContext,
  ): Promise<void> {
    await this.bill(tx, record.id);
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const bill = await this.bill(tx, record.id);
    // The consultant and the employer hold roles limited to their own organisation.
    return { confidential: false, ownerOrgId: bill.ownerOrgId, stepAssignsCompany: true };
  }

  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const organisationId = context.factsPublic[COMPANY_FACT[step.key] ?? ''];
    const billId = context.factsPublic['billId'];
    if (typeof organisationId !== 'string' || typeof billId !== 'string') return [];
    const bill = await this.bill(tx, billId);
    const users = await this.reviewers.eligible(tx, {
      tenantId: bill.tenantId,
      projectId: context.projectId,
      organisationId,
      ownerOrgId: bill.ownerOrgId,
      permissions: [...new Set(stepOutcomePermissions(step).values())] as Permission[],
    });
    return users.map((userId) => ({ userId, organisationId }));
  }

  /** The company of an open step may act on the bill's approval. */
  async onStepOpened(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    const { cause } = context;
    await this.grants.grantToOpenStep(
      tx,
      cause.kind === 'person' ? { userId: cause.userId } : 'workflow_timer',
      { stepId: context.step.id, recordType: BOQ_RECORD_TYPE, recordId: context.record.id },
    );
  }

  /** A step nobody can take would never open: what led to it is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(boqNoReviewer());
  }

  async onReturned(tx: TenantTransaction, event: ReturnedEvent): Promise<void> {
    await this.settle(tx, event.record.id, 'returned');
  }

  async onClosed(tx: TenantTransaction, event: ClosedEvent): Promise<undefined> {
    if (event.outcome === 'approved' || event.outcome === 'approved_with_comments') {
      await this.settle(tx, event.record.id, 'approved');
    }
    return undefined;
  }

  /** The database lets only the right company of the contract make this move. */
  private async settle(
    tx: TenantTransaction,
    billId: string,
    status: 'returned' | 'approved',
  ): Promise<void> {
    const moved = await tx
      .update(boqRevision)
      .set({ status })
      .where(and(eq(boqRevision.billId, billId), eq(boqRevision.status, 'submitted')))
      .returning({ id: boqRevision.id });
    if (moved.length !== 1) throw new Error(`Bill ${billId} has no revision under review.`);
  }

  private async bill(tx: TenantTransaction, id: string) {
    const [bill] = await tx.select().from(boqBill).where(eq(boqBill.id, id));
    if (bill === undefined) throw boqNotFound();
    return bill;
  }
}
