import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { BlockerAccess } from './blocker.access.js';
import { blockerForbidden, blockerNotFound, stateConflict } from './blocker.errors.js';
import { emitStatusChanged } from './blocker.events.js';
import { type BlockerStep, changesOf, onSide, STEP_RULES } from './blocker.lifecycle.rules.js';
import type { Blocker, BlockerViewer } from './blocker.model.js';
import type { BlockerRepository } from './blocker.repository.js';
import { dubaiDate } from './blocker.rules.js';
import { may } from './blocker.visibility.js';

export interface StepInput {
  readonly blockerId: string;
  /** From `If-Match`: the version the caller read. */
  readonly expectedRowVersion: number;
  readonly note?: string | undefined;
  readonly lang?: 'en' | 'ar' | undefined;
  /** Acknowledge only: when the blocking side expects to clear it. */
  readonly expectedClearDate?: string | undefined;
}

export interface BlockerLifecycleDependencies {
  readonly repository: BlockerRepository;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
  readonly outbox: Outbox;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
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
    const blocker = await this.authorised(tx, viewer, step, input.blockerId);
    assertRowVersionMatches(input.expectedRowVersion, blocker.rowVersion);
    if (blocker.status !== rule.from || (step === 'acknowledge' && blocker.acknowledgedAt)) {
      throw stateConflict(step);
    }
    this.check(step, input);
    await this.write(tx, viewer, step, blocker, input);
    const changed = await this.deps.repository.findStored(tx, viewer.projectId, blocker.id);
    await emitStatusChanged(this.deps.outbox, tx, viewer, changed);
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
  ): Promise<Blocker> {
    const { repository } = this.deps;
    const { standing, visibility } = await this.access.authorise(tx, viewer);
    const blocker = await repository.lockVisible(tx, viewer.projectId, visibility, blockerId);
    if (blocker === null) throw blockerNotFound();
    const { side, permission } = STEP_RULES[step];
    const locationPath =
      blocker.locationId === null
        ? null
        : await repository.placePath(tx, viewer.projectId, blocker.locationId);
    const allowed =
      standing.active &&
      onSide(blocker, side, viewer.principal.orgId) &&
      may(viewer, permission, { locationPath, discipline: blocker.discipline });
    if (!allowed) throw blockerForbidden();
    return blocker;
  }

  private check(step: BlockerStep, { note, expectedClearDate }: StepInput): void {
    if (STEP_RULES[step].noteRequired && note === undefined) {
      throw new RequestValidationError([{ path: 'note', message: 'Say what is not cleared.' }]);
    }
    if (expectedClearDate !== undefined && expectedClearDate < dubaiDate(this.deps.clock.now())) {
      throw new RequestValidationError([{ path: 'expectedClearDate', message: 'Today or later.' }]);
    }
    this.deps.moneyGuard.checkAll({ note });
  }

  private async write(
    tx: TenantTransaction,
    { principal, projectId }: BlockerViewer,
    step: BlockerStep,
    blocker: Blocker,
    { note, lang, expectedClearDate }: StepInput,
  ): Promise<void> {
    const { repository, audit, clock } = this.deps;
    const rule = STEP_RULES[step];
    const at = clock.now();
    const { userId, tenantId } = principal;
    await repository.change(tx, projectId, blocker, {
      ...changesOf(step, blocker, { userId, at, expectedClearDate }),
      status: rule.to,
      updatedBy: userId,
      updatedAt: at,
    });
    await repository.recordUpdate(tx, {
      tenantId,
      projectId,
      blockerId: blocker.id,
      kind: rule.kind,
      note: note ?? null,
      lang: lang ?? null,
      statusBefore: blocker.status,
      statusAfter: rule.to,
      clearDateBefore: blocker.expectedClearDate,
      clearDateAfter: expectedClearDate ?? blocker.expectedClearDate,
      byUserId: userId,
      at,
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: `blocker.${rule.kind}`,
      recordType: 'blocker',
      recordId: blocker.id,
      before: { status: blocker.status, rowVersion: blocker.rowVersion },
      after: { status: rule.to },
    });
  }
}
