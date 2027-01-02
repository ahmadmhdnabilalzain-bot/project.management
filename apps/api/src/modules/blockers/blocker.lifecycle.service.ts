import { randomUUID } from 'node:crypto';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { BlockerAccess } from './blocker.access.js';
import { blockerForbidden, blockerNotFound, notOpen, stateConflict } from './blocker.errors.js';
import { emitStatusChanged } from './blocker.events.js';
import type { BlockerFlow } from './blocker.flow.js';
import { type BlockerStep, isTheirs, stateAllows, STEP_RULES } from './blocker.lifecycle.rules.js';
import type { Blocker, BlockerViewer } from './blocker.model.js';
import { reassignmentOf } from './blocker.reassignment.js';
import type { BlockerRepository } from './blocker.repository.js';
import { dubaiDate } from './blocker.rules.js';
import { writeStep } from './blocker.transitions.js';
import type { BlockerVisibility } from './blocker.visibility.js';

export interface StepInput {
  readonly blockerId: string;
  /** From `If-Match`: the version the caller read. */
  readonly expectedRowVersion: number;
  readonly note?: string | undefined;
  readonly lang?: 'en' | 'ar' | undefined;
  /** Acknowledge and re-date: when the blocking side expects to clear it. */
  readonly expectedClearDate?: string | undefined;
  /** Cancel and reassign: why. Kept as the note of the history row. */
  readonly reason?: string | undefined;
  /** Reassign only. */
  readonly blockingOrgId?: string | undefined;
}

export interface BlockerLifecycleDependencies {
  readonly repository: BlockerRepository;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
  readonly outbox: Outbox;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
  readonly flow: Pick<BlockerFlow, 'decide' | 'follow'>;
}

/** The history kinds the event names, because its status does not tell them apart. */
function changeOf(kind: string): 'redated' | 'cancelled' | 'reassigned' | undefined {
  return kind === 'redated' || kind === 'cancelled' || kind === 'reassigned' ? kind : undefined;
}

/** The life cycle of a raised blocker: who may move it where (design section 4). */
export class BlockerLifecycleService {
  private readonly access: BlockerAccess;

  constructor(private readonly deps: BlockerLifecycleDependencies) {
    this.access = new BlockerAccess(deps.repository);
  }

  async apply(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    step: BlockerStep,
    input: StepInput,
  ): Promise<Blocker> {
    const rule = STEP_RULES[step];
    const { blocker, visibility, mayTake } = await this.authorised(
      tx,
      viewer,
      step,
      input.blockerId,
    );
    // A date named with another step sets the date, and needs the right to set it.
    if (input.expectedClearDate !== undefined && !mayTake('redate')) throw blockerForbidden();
    assertRowVersionMatches(input.expectedRowVersion, blocker.rowVersion);
    if (!stateAllows(step, blocker)) {
      throw rule.needsOpen ? notOpen(step) : stateConflict(step);
    }
    // Refused like a second acknowledgement: nothing would change, so nothing is announced.
    if (step === 'redate' && input.expectedClearDate === blocker.expectedClearDate) {
      throw stateConflict(step);
    }
    this.check(step, input);
    const moved =
      input.blockingOrgId === undefined
        ? undefined
        : await reassignmentOf(this.deps.repository, tx, visibility, blocker, input.blockingOrgId);
    const decided = await this.deps.flow.decide(tx, viewer, step, blocker, input);
    if (!decided) {
      const { userId, tenantId } = viewer.principal;
      const actor = { userId, tenantId, projectId: viewer.projectId };
      const withdraws = step === 'cancel' || step === 'reassign';
      const previous = withdraws
        ? (await this.deps.repository.engineRef(tx, viewer.projectId, blocker.id)).instanceId
        : null;
      const next = step === 'reassign' ? randomUUID() : undefined;
      const changes =
        next === undefined || moved === undefined ? moved : { ...moved, workflowInstanceId: next };
      await writeStep(this.deps, tx, actor, step, blocker, input, changes);
      const written = await this.deps.repository.findStored(tx, viewer.projectId, blocker.id);
      await emitStatusChanged(this.deps.outbox, tx, viewer, written, changeOf(rule.kind));
      if (withdraws) await this.deps.flow.follow(tx, viewer, written, { previous, next });
    }
    const changed = await this.deps.repository.findStored(tx, viewer.projectId, blocker.id);
    this.deps.logger.info(
      { projectId: viewer.projectId, blockerId: blocker.id, step, status: changed.status },
      'Blocker moved',
    );
    return changed;
  }

  /** Refuses as `apply` would for this caller, whatever the state: run before a replay. */
  async assertMay(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    step: BlockerStep,
    blockerId: string,
  ): Promise<void> {
    await this.authorised(tx, viewer, step, blockerId);
  }

  /** Locks the blocker: `404` if unseen, `403` if seen and not the caller's step. */
  private async authorised(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    step: BlockerStep,
    blockerId: string,
  ): Promise<{
    readonly blocker: Blocker;
    readonly visibility: BlockerVisibility;
    /** Whether another step on this blocker is also this caller's. */
    readonly mayTake: (other: BlockerStep) => boolean;
  }> {
    const { repository } = this.deps;
    const { standing, visibility } = await this.access.authorise(tx, viewer);
    const blocker = await repository.lockVisible(tx, viewer.projectId, visibility, blockerId);
    if (blocker === null) throw blockerNotFound();
    const locationPath =
      blocker.locationId === null
        ? null
        : await repository.placePath(tx, viewer.projectId, blocker.locationId);
    const mayTake = (other: BlockerStep): boolean =>
      isTheirs(other, blocker, viewer, standing, locationPath);
    if (!mayTake(step)) throw blockerForbidden();
    return { blocker, visibility, mayTake };
  }

  private check(step: BlockerStep, { note, reason, expectedClearDate }: StepInput): void {
    if (STEP_RULES[step].noteRequired && note === undefined) {
      throw new RequestValidationError([{ path: 'note', message: 'Say what is not cleared.' }]);
    }
    if (expectedClearDate !== undefined && expectedClearDate < dubaiDate(this.deps.clock.now())) {
      throw new RequestValidationError([{ path: 'expectedClearDate', message: 'Today or later.' }]);
    }
    this.deps.moneyGuard.checkAll({ note, reason });
  }
}
