/**
 * The engine side of a blocker (design `blocker-register.md` section 4): one instance from the
 * raise, a clear step and a confirm step. A route that clears, confirms or reopens records the
 * decision, and `BlockerWorkflow` writes what it means in the same transaction.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ActorContext, WorkflowEngineService } from '../platform/workflow/index.js';
import {
  BLOCKER_RECORD_TYPE,
  BLOCKER_TEMPLATE_KEY,
  CLEAR_STEP,
  CONFIRM_STEP,
  ensureBlockerChain,
} from './blocker.chain.js';
import { stateConflict } from './blocker.errors.js';
import type { BlockerStep } from './blocker.lifecycle.rules.js';
import type { Blocker, BlockerViewer } from './blocker.model.js';
import type { BlockerRepository } from './blocker.repository.js';
import type { StepWords } from './blocker.transitions.js';
import type { BlockerWorkflow } from './blocker.workflow.js';

interface Decision {
  readonly stepKey: string;
  readonly outcome: 'approved' | 'rejected';
}

const DECISIONS: Partial<Record<BlockerStep, Decision>> = {
  resolve: { stepKey: CLEAR_STEP, outcome: 'approved' },
  confirm: { stepKey: CONFIRM_STEP, outcome: 'approved' },
  reopen: { stepKey: CONFIRM_STEP, outcome: 'rejected' },
};

export class BlockerFlow {
  constructor(
    private readonly engine: WorkflowEngineService,
    private readonly workflow: BlockerWorkflow,
    private readonly repository: BlockerRepository,
  ) {}

  /**
   * Starts the instance whose id the blocker already names, with its raiser as the submitter
   * whoever acts. `follows` is the withdrawn instance of the same blocker.
   */
  async start(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    blocker: Blocker,
    { instanceId, follows }: { readonly instanceId: string; readonly follows?: string },
  ): Promise<void> {
    const { raisedBy } = await this.repository.engineRef(tx, viewer.projectId, blocker.id);
    await ensureBlockerChain(tx, viewer.principal.tenantId);
    await this.engine.submit(tx, {
      instanceId,
      actor: await this.actorOf(tx, viewer),
      submitter: { userId: raisedBy, organisationId: blocker.ownerOrgId },
      record: { type: BLOCKER_RECORD_TYPE, id: blocker.id },
      templateKey: BLOCKER_TEMPLATE_KEY,
      factsPublic: factsOf(blocker),
      ...(follows === undefined ? {} : { previousInstanceId: follows }),
    });
  }

  /** "Not ours" was answered: no step takes a resolve until a hand-over or a cancel. */
  async clearDeclined(
    tx: TenantTransaction,
    projectId: string,
    blocker: Blocker,
  ): Promise<boolean> {
    if (blocker.status !== 'open') return false;
    const { instanceId } = await this.repository.engineRef(tx, projectId, blocker.id);
    return instanceId !== null && (await this.stepOf(tx, instanceId, CLEAR_STEP)) === undefined;
  }

  /**
   * Records the decision a step of the routes stands for. `false` when the step is not a decision
   * or no open step takes it (a blocker raised before the engine): the caller writes it then.
   */
  async decide(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    step: BlockerStep,
    blocker: Blocker,
    words: StepWords,
  ): Promise<boolean> {
    const decision = DECISIONS[step];
    if (decision === undefined) return false;
    const { instanceId } = await this.repository.engineRef(tx, viewer.projectId, blocker.id);
    if (instanceId === null) return false;
    const actor = await this.actorOf(tx, viewer);
    let open = await this.stepOf(tx, instanceId, decision.stepKey);
    if (open === undefined) {
      // "Not ours" left the instance waiting: only a reassignment or a cancel goes on.
      if (step === 'resolve') throw stateConflict(step);
      return false;
    }
    // Somebody given the role after the step opened is as entitled as those given it before.
    if (!open.candidates.some((candidate) => candidate.userId === actor.userId)) {
      await this.engine.reassign(tx, {
        actor,
        instanceId,
        stepId: open.id,
        reason: 'The person acting holds the role since the step opened.',
      });
      open = (await this.stepOf(tx, instanceId, decision.stepKey)) ?? open;
    }
    await this.workflow.during(tx, { lang: words.lang }, () =>
      this.engine.decide(tx, {
        actor,
        instanceId,
        stepId: open.id,
        outcome: decision.outcome,
        comment: words.note,
      }),
    );
    if (step === 'reopen') {
      // The raiser's company sends it round again: a new cycle, back at the clear step.
      await this.engine.resubmit(tx, { actor, instanceId, factsPublic: factsOf(blocker) });
    }
    return true;
  }

  /**
   * What a cancel or a reassignment does to the instance, after the blocker was written: the old
   * one is withdrawn, and `next` (the id a reassignment put on the blocker) takes its place.
   */
  async follow(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    blocker: Blocker,
    { previous, next }: { readonly previous: string | null; readonly next?: string | undefined },
  ): Promise<void> {
    if (previous !== null) {
      const { state } = await this.engine.get(tx, previous);
      if (state.status !== 'closed') {
        await this.engine.systemWithdraw(tx, {
          instanceId: previous,
          reasonCode: next === undefined ? 'cancelled' : 'reassigned',
        });
      }
    }
    if (next === undefined) return;
    await this.start(tx, viewer, blocker, {
      instanceId: next,
      ...(previous === null ? {} : { follows: previous }),
    });
  }

  private async stepOf(tx: TenantTransaction, instanceId: string, stepKey: string) {
    const { state } = await this.engine.get(tx, instanceId);
    return state.steps.find(
      (step) =>
        step.key === stepKey &&
        step.cycle === state.cycle &&
        (step.status === 'open' || step.status === 'unassignable'),
    );
  }

  private async actorOf(tx: TenantTransaction, viewer: BlockerViewer): Promise<ActorContext> {
    const { userId, orgId } = viewer.principal;
    const [row] = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, viewer.projectId),
          eq(participants.organisationId, orgId),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(participants.createdAt, participants.id)
      .limit(1);
    if (row === undefined) throw new Error('A company without a part in the project cannot act.');
    return { userId, organisationId: orgId, participantId: row.id };
  }
}

/** Ids, enums and flags only (design section 7): never a word of the blocker. */
function factsOf(blocker: Blocker): Record<string, string> {
  const facts = {
    blockerId: blocker.id,
    raisingOrgId: blocker.ownerOrgId,
    blockedOrgId: blocker.blockedOrgId,
    blockingOrgId: blocker.blockingOrgId,
    proxyOrgId: blocker.proxyOrgId,
    reasonCategory: blocker.reasonCategory,
    impactLevel: blocker.impactLevel,
    locationId: blocker.locationId,
    wbsNodeId: blocker.wbsNodeId,
  };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== null)) as Record<
    string,
    string
  >;
}
