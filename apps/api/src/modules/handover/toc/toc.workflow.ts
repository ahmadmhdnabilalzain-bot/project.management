/** What a certificate gives the approval engine (ADR-0014): inspect, recommend, then certify. */
import type { Permission } from '@pm/policy';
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
import { lockProjectGate } from '../../../platform/database/project-gate-lock.js';
import {
  completionDateInvalid,
  gateRefused,
  handoverForbidden,
  handoverNotFound,
  tocNoDecider,
} from '../handover.errors.js';
import { ProjectCompanies } from '../handover.parties.js';
import { noteDecision } from '../review/closeout-decision.audit.js';
import type { CloseoutDeciders } from '../review/closeout-deciders.js';
import { TOC_RECORD_TYPE, toc, tocOutstandingItem } from '../persistence/toc-schema.js';
import { firstRefusal } from './domain/gate.js';
import { isConsultantStep, TOC_STEPS, type TocStepKey } from './toc-chain.js';
import { inspectorRoles, stillInspects } from './toc-deciders.js';
import { gateInputs, outstandingItems, type PopulationSources } from './toc-populations.js';
import * as repository from './toc.repository.js';
import type { StoredToc } from './toc.repository.js';

export interface TocWorkflowDependencies extends PopulationSources {
  readonly deciders: CloseoutDeciders;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

type TocChange = Partial<typeof toc.$inferInsert>;

const APPROVED_ACTION: Readonly<Record<TocStepKey, string>> = {
  inspect: 'toc.inspected',
  recommend: 'toc.recommended',
  issueEngineer: 'toc.certified',
  issueEmployer: 'toc.certified',
};

export class TocWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(private readonly deps: TocWorkflowDependencies) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await repository.findToc(tx, record.id, { lock: true })) === undefined) {
      throw handoverNotFound();
    }
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The requester, the consultant and the company that certifies. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const row = await this.current(tx, record.id);
    const parties = [row.requesterOrgId, row.consultantOrgId, row.issuerOrgId];
    if (!parties.includes(actor.organisationId)) throw handoverNotFound();
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const row = await this.current(tx, record.id);
    return { confidential: false, ownerOrgId: row.requesterOrgId };
  }

  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['tocId'];
    if (typeof id !== 'string') return [];
    const row = await this.current(tx, id);
    const consultantStep = isConsultantStep(step.key);
    const organisationId = consultantStep ? row.consultantOrgId : row.issuerOrgId;
    if (organisationId === null) return [];
    const companies = await ProjectCompanies.of(tx, context.projectId);
    // Nobody of the contractor's side inspects or certifies, whatever role they hold.
    if (companies.isContractorSide(organisationId)) return [];
    const users = await this.deps.deciders.of(tx, {
      tenantId: row.tenantId,
      projectId: context.projectId,
      organisationId,
      permission: step.permission as Permission,
      record: { ownerOrgId: row.requesterOrgId, disciplineCode: null },
      ...(consultantStep ? { roles: inspectorRoles(companies) } : {}),
    });
    return users.map((userId) => ({ userId, organisationId }));
  }

  /** A step nobody can take would never open: what would open it is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(tocNoDecider());
  }

  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // A deemed or system outcome never takes anything over.
    if (context.cause.kind !== 'person') throw handoverForbidden();
    const row = await this.current(tx, context.record.id);
    const companies = await ProjectCompanies.of(tx, row.projectId);
    if (companies.isContractorSide(context.cause.organisationId)) throw handoverForbidden();
    if (isConsultantStep(context.step.key)) {
      const actor = { companies, userId: context.cause.userId };
      if (!(await stillInspects(tx, this.deps.deciders, row, actor))) throw handoverForbidden();
    }

    const returned = context.step.outcome === 'revise_and_resubmit';
    const change = returned
      ? { status: 'refused' as const }
      : await this.approved(tx, context, row);
    await tx
      .update(toc)
      .set({
        ...change,
        rowVersion: row.rowVersion + 1,
        updatedBy: context.cause.userId,
        updatedAt: this.deps.clock.now(),
      })
      .where(eq(toc.id, row.id));
    await noteDecision(this.deps.audit, tx, context.cause, {
      action: returned ? 'toc.refused' : APPROVED_ACTION[context.step.key as TocStepKey],
      record: { type: TOC_RECORD_TYPE, id: row.id },
      detail: { projectId: row.projectId, roundNo: row.roundNo },
    });
  }

  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async approved(
    tx: TenantTransaction,
    context: StepHookContext,
    row: StoredToc,
  ): Promise<TocChange> {
    switch (context.step.key) {
      case TOC_STEPS.inspect:
        return { status: 'under_inspection' };
      case TOC_STEPS.recommend:
        if (row.completionDate === null) throw completionDateInvalid('missing');
        await this.snapshot(tx, row, 1);
        return { status: 'recommended' };
      default:
        return this.certify(tx, context, row);
    }
  }

  /** The gate again, under the lock that holds off every writer of what it reads. */
  private async certify(
    tx: TenantTransaction,
    context: StepHookContext,
    row: StoredToc,
  ): Promise<TocChange> {
    if (context.cause.kind !== 'person') throw handoverForbidden();
    await lockProjectGate(tx, { ...row, mode: 'exclusive' });
    const refusal = firstRefusal(await gateInputs(tx, this.deps, row.projectId));
    if (refusal !== null) throw gateRefused(refusal);
    await this.snapshot(tx, row, 2);
    const decision = context.decisions.at(-1);
    return {
      status: 'certified',
      certifiedBy: context.cause.userId,
      certifiedOrgId: context.cause.organisationId,
      certifiedAt: this.deps.clock.now(),
      signatureEventId: decision?.signatureEventId ?? null,
    };
  }

  private async snapshot(tx: TenantTransaction, row: StoredToc, snapshotNo: 1 | 2): Promise<void> {
    const open = await outstandingItems(tx);
    if (open.length === 0) return;
    await tx.insert(tocOutstandingItem).values(
      open.map((item) => ({
        tenantId: row.tenantId,
        projectId: row.projectId,
        tocId: row.id,
        roundNo: row.roundNo,
        snapshotNo,
        recordId: item.id,
        recordRef: item.ref,
        statusAtSnapshot: item.status,
        ownerOrgId: item.ownerOrgId,
      })),
    );
  }

  private async current(tx: TenantTransaction, id: string): Promise<StoredToc> {
    const row = await repository.findToc(tx, id);
    if (row === undefined) throw handoverNotFound();
    return row;
  }
}
