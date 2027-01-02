/** What a blocker gives the approval engine (ADR-0014): who may decide, and what a decision writes. */
import { BLOCKER_OVERSIGHT_PARTY_TYPES } from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type {
  ActorContext,
  AssigneeContext,
  AssigneeResolver,
  Candidate,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  StepDefinition,
  StepHookContext,
  WorkflowModulePort,
} from '../platform/workflow/index.js';
import { CLEAR_STEP, CONFIRM_STEP } from './blocker.chain.js';
import { blockerNotFound, stateConflict } from './blocker.errors.js';
import { emitStatusChanged } from './blocker.events.js';
import { type BlockerStep, stateAllows } from './blocker.lifecycle.rules.js';
import type { Blocker } from './blocker.model.js';
import type { BlockerRepository } from './blocker.repository.js';
import type { BlockerReviewers } from './blocker.reviewers.js';
import { writeStep } from './blocker.transitions.js';

/** What a route adds to its decision that the engine does not carry. */
export interface DecisionIntent {
  readonly lang?: 'en' | 'ar' | undefined;
}

export interface BlockerWorkflowDependencies {
  readonly repository: BlockerRepository;
  readonly reviewers: BlockerReviewers;
  readonly audit: AuditWriter;
  readonly outbox: Outbox;
  readonly clock: Clock;
}

export class BlockerWorkflow implements WorkflowModulePort, AssigneeResolver {
  private readonly intents = new WeakMap<TenantTransaction, DecisionIntent>();

  constructor(private readonly deps: BlockerWorkflowDependencies) {}

  /** Marks the decisions made in `work` as taken by a route of this module. */
  async during<T>(
    tx: TenantTransaction,
    intent: DecisionIntent,
    work: () => Promise<T>,
  ): Promise<T> {
    this.intents.set(tx, intent);
    try {
      return await work();
    } finally {
      this.intents.delete(tx);
    }
  }

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await this.deps.repository.lockById(tx, record.id)) === null) throw blockerNotFound();
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The parties to the blocker and those who oversee the project; nobody else. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const { blocker, projectId } = await this.current(tx, record.id);
    const parties = [
      blocker.ownerOrgId,
      blocker.blockedOrgId,
      blocker.blockingOrgId,
      blocker.proxyOrgId,
    ];
    if (parties.includes(actor.organisationId)) return;
    const seats = await this.deps.repository.members(tx, projectId, [actor.organisationId]);
    if (!seats.some((seat) => BLOCKER_OVERSIGHT_PARTY_TYPES.includes(seat.partyType))) {
      throw blockerNotFound();
    }
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const { blocker, projectId } = await this.current(tx, record.id);
    const locationPath = await this.locationPathOf(tx, projectId, blocker);
    return {
      confidential: false,
      ...(blocker.discipline === null ? {} : { discipline: blocker.discipline }),
      ...(locationPath === null ? {} : { locationPath }),
    };
  }

  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const { blocker, projectId, tenantId } = await this.current(tx, factId(context));
    const organisationId = holderOf(step.key, blocker);
    const users = await this.deps.reviewers.holders(tx, {
      tenantId,
      projectId,
      organisationId,
      permission: step.key === CLEAR_STEP ? 'blocker:acknowledge' : 'blocker:close',
      placement: {
        locationPath: await this.locationPathOf(tx, projectId, blocker),
        discipline: blocker.discipline,
      },
    });
    return users.map((userId) => ({ userId, organisationId }));
  }

  async organisationOf(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<string> {
    return holderOf(step.key, (await this.current(tx, factId(context))).blocker);
  }

  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    const { cause, record, step, decisions } = context;
    // Nothing decides a blocker but a person (design section 4).
    if (cause.kind !== 'person') throw stateConflict('resolve');
    const move = moveOf(step.key, step.outcome);
    // "Not ours": the blocker stays open until somebody reassigns or cancels it.
    if (move === undefined) return;
    const intent = this.intents.get(tx);
    // Sending it round again needs the resubmission that only the route of this module makes.
    if (move === 'reopen' && intent === undefined) throw stateConflict(move);
    const { blocker, projectId, tenantId } = await this.current(tx, record.id);
    if (!stateAllows(move, blocker)) throw stateConflict(move);
    const actor = { userId: cause.userId, tenantId, projectId };
    const note = decisions.at(-1)?.comment ?? undefined;
    await writeStep(this.deps, tx, actor, move, blocker, { note, lang: intent?.lang });
    const written = await this.deps.repository.findStored(tx, projectId, record.id);
    const viewer = { principal: { userId: cause.userId }, projectId };
    await emitStatusChanged(this.deps.outbox, tx, viewer, written);
  }

  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async current(tx: TenantTransaction, id: string) {
    const held = await this.deps.repository.lockById(tx, id);
    if (held === null) throw blockerNotFound();
    const blocker = await this.deps.repository.findStored(tx, held.projectId, id);
    return { blocker, ...held };
  }

  private locationPathOf(
    tx: TenantTransaction,
    projectId: string,
    blocker: Blocker,
  ): Promise<string | null> {
    return blocker.locationId === null
      ? Promise.resolve(null)
      : this.deps.repository.placePath(tx, projectId, blocker.locationId);
  }
}

function moveOf(stepKey: string, outcome: string | null): BlockerStep | undefined {
  if (stepKey === CLEAR_STEP) return outcome === 'approved' ? 'resolve' : undefined;
  if (stepKey !== CONFIRM_STEP) return undefined;
  return outcome === 'approved' ? 'confirm' : 'reopen';
}

/** The company a step is for: whoever holds the work clears it, whoever raised it confirms. */
const holderOf = (stepKey: string, blocker: Blocker): string =>
  stepKey === CLEAR_STEP ? (blocker.proxyOrgId ?? blocker.blockingOrgId) : blocker.ownerOrgId;

function factId(context: AssigneeContext): string {
  const id = context.factsPublic['blockerId'];
  if (typeof id !== 'string') throw blockerNotFound();
  return id;
}
