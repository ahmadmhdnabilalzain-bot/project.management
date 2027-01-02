import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import {
  type InstanceRepository,
  WORKFLOW_RULES,
  type WorkflowEngineService,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';
import { mayBeRevised } from './domain/submittal-actions.js';
import { checkCommand, type SubmittalCommand } from './domain/submittal-state.js';
import { type MaterialSamples, SAMPLE_KIND } from './material-samples.port.js';
import { latestInstance } from './submittal-instance.js';
import { positionOf } from './submittal-position.js';
import {
  insertRevision,
  discardDraft,
  withdrawRevisions,
} from './submittal-revision.repository.js';
import {
  notAllowed,
  notFound,
  SUBMITTAL_ERROR_REASONS,
  SubmittalError,
} from './submittal.errors.js';
import { toAuditSnapshot } from './submittal.mapper.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from './submittal.model.js';
import type { SubmittalRepository } from './submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE, SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';
import type { SubmittalWorkflow } from './submittal.workflow.js';

export type LifecycleCommand = Extract<
  SubmittalCommand,
  'recall' | 'withdraw' | 'startRevision' | 'discardRevision'
>;

export interface LifecycleRequest {
  readonly caller: SubmittalCaller;
  readonly actor: ActorContext;
  readonly projectId: string;
  readonly access: SubmittalAccess;
  readonly id: string;
  readonly expectedRowVersion: number;
}

export interface LifecycleDependencies {
  readonly repository: Pick<SubmittalRepository, 'find'>;
  readonly workflow: Pick<SubmittalWorkflow, 'lockRecord'>;
  readonly engine: Pick<WorkflowEngineService, 'get' | 'recall' | 'withdraw' | 'systemWithdraw'>;
  readonly instances: Pick<InstanceRepository, 'listByRecord'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly samples: Pick<MaterialSamples, 'revisionStarted'>;
  readonly clock: Clock;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

const RIGHT_OF: Readonly<
  Record<LifecycleCommand, 'maySubmit' | 'mayClose' | 'mayCreate' | 'mayEdit'>
> = {
  recall: 'maySubmit',
  withdraw: 'mayClose',
  startRevision: 'mayCreate',
  discardRevision: 'mayEdit',
};

const AUDIT_ACTION: Readonly<Record<LifecycleCommand, string>> = {
  recall: 'submittal.recall',
  withdraw: 'submittal.withdraw',
  startRevision: 'submittal.revision_start',
  discardRevision: 'submittal.revision_discarded',
};

const wrongState = (message: string) =>
  new SubmittalError(SUBMITTAL_ERROR_REASONS.stateInvalid, message);

/** What happens to a submittal after it was sent: recall, withdrawal and the next revision. */
export class SubmittalLifecycleService {
  constructor(private readonly dependencies: LifecycleDependencies) {}

  /** May this caller run this command? Also asked before a stored answer is replayed to them. */
  async assertMay(
    tx: TenantTransaction,
    command: LifecycleCommand,
    { projectId, access, id }: Pick<LifecycleRequest, 'projectId' | 'access' | 'id'>,
  ): Promise<Submittal> {
    const found = await this.dependencies.repository.find(tx, projectId, id);
    if (found === null || !access.mayView(found)) throw notFound();
    if (!access[RIGHT_OF[command]](found)) throw notAllowed();
    return found;
  }

  /** Takes it back from review, before any decision, as a draft of the same revision. */
  recallIn(tx: TenantTransaction, request: LifecycleRequest): Promise<Submittal> {
    return this.run(tx, 'recall', request, async (before) => {
      const verdict = checkCommand('recall', positionOf(before));
      if (before.sharedOutside && (verdict.ok || verdict.refusal === 'decision_recorded')) {
        throw new WorkflowRuleError(
          WORKFLOW_RULES.recallNotAllowed,
          'Another company has this now, so it cannot be recalled. To change it, withdraw it and send a new revision.',
        );
      }
      if (!verdict.ok && verdict.refusal === 'decision_recorded') {
        throw new WorkflowRuleError(
          WORKFLOW_RULES.recallNotAllowed,
          'A step has been decided, so the submittal can no longer be recalled.',
        );
      }
      const [step] = before.reviewSteps;
      if (!verdict.ok || step === undefined) throw wrongState('Nothing is under review.');
      // The engine lets only the person who sent it recall it, and checks the decisions again.
      await this.dependencies.engine.recall(tx, {
        actor: request.actor,
        instanceId: step.instanceId,
      });
    });
  }

  /** Ends the submittal for good. Never once it was approved. */
  withdrawIn(tx: TenantTransaction, request: LifecycleRequest): Promise<Submittal> {
    return this.run(tx, 'withdraw', request, async (before) => {
      if (!checkCommand('withdraw', positionOf(before)).ok) {
        throw wrongState('A withdrawn submittal, or one that was approved, cannot be withdrawn.');
      }
      await this.closeChain(tx, request);
      await withdrawRevisions(tx, before, {
        userId: request.caller.userId,
        at: this.dependencies.clock.now(),
      });
    });
  }

  /** The draft of the next revision, after the last one was sent back. */
  startRevisionIn(tx: TenantTransaction, request: LifecycleRequest): Promise<Submittal> {
    return this.run(tx, 'startRevision', request, async (before) => {
      if (!mayBeRevised(positionOf(before))) {
        throw wrongState(
          'Only a submittal that was sent back or withdrawn, or an approved sample, can be revised.',
        );
      }
      const { caller } = request;
      const id = randomUUID();
      await insertRevision(tx, before, {
        id,
        tenantId: caller.tenantId,
        userId: caller.userId,
        at: this.dependencies.clock.now(),
      });
      await this.dependencies.grants.grant(
        tx,
        { userId: caller.userId },
        {
          recordType: SUBMITTAL_REVISION_RECORD_TYPE,
          recordId: id,
          orgId: before.ownerOrgId,
          grantRole: 'originator',
        },
      );
      if (before.kind === SAMPLE_KIND) {
        await this.dependencies.samples.revisionStarted(tx, {
          tenantId: caller.tenantId,
          projectId: before.projectId,
          submittalId: before.id,
          previousRevisionId: before.revisionId,
          revisionId: id,
          userId: caller.userId,
        });
      }
    });
  }

  /** Throws away the draft that follows an approval; the submittal shows its earlier revision. */
  discardRevisionIn(tx: TenantTransaction, request: LifecycleRequest): Promise<Submittal> {
    return this.run(tx, 'discardRevision', request, async (before) => {
      if (!checkCommand('discardRevision', positionOf(before)).ok) {
        throw wrongState('Only the draft of a revision that follows an approval is thrown away.');
      }
      await discardDraft(tx, before, {
        userId: request.caller.userId,
        at: this.dependencies.clock.now(),
      });
    });
  }

  /** The record lock, the version the caller saw, the change and its audit entry. */
  private async run(
    tx: TenantTransaction,
    command: LifecycleCommand,
    request: LifecycleRequest,
    change: (before: Submittal) => Promise<void>,
  ): Promise<Submittal> {
    const { repository, workflow, audit, logger } = this.dependencies;
    const { caller, projectId, id, expectedRowVersion } = request;
    // The record lock first, as a decision takes it: the two queue, and the second sees the first.
    await workflow.lockRecord(tx, { type: SUBMITTAL_RECORD_TYPE, id });
    const before = await this.assertMay(tx, command, request);
    if (before.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, before.rowVersion);
    }
    await change(before);
    const after = await repository.find(tx, projectId, id);
    if (after === null) throw new Error(`Submittal ${id} cannot be read back.`);
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: AUDIT_ACTION[command],
      recordType: SUBMITTAL_RECORD_TYPE,
      recordId: id,
      before: toAuditSnapshot(before),
      after: toAuditSnapshot(after),
    });
    logger.info({ projectId, submittalId: id, command }, 'Submittal command applied');
    return after;
  }

  /**
   * Closes the chain. One that waits for a resubmission its author withdraws as their own act. A
   * review under way, or a colleague with the right to close, goes through the module, and the
   * audit entry names the person. (The author's own withdrawal of a review would be a recall.)
   */
  private async closeChain(tx: TenantTransaction, request: LifecycleRequest): Promise<void> {
    const { engine, instances } = this.dependencies;
    const latest = await latestInstance(tx, instances, request.id);
    if (latest === null || latest.status === 'closed') return;
    const { state } = await engine.get(tx, latest.id);
    const isAuthor =
      latest.status === 'awaiting_resubmission' &&
      state.submitterId === request.actor.userId &&
      state.submitterOrganisationId === request.actor.organisationId;
    if (isAuthor) {
      await engine.withdraw(tx, { actor: request.actor, instanceId: latest.id });
    } else {
      await engine.systemWithdraw(tx, { instanceId: latest.id, reasonCode: 'cancelled' });
    }
  }
}
