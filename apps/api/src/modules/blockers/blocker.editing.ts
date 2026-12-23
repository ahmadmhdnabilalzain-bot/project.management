/**
 * Changing what a blocker says (design section 4): the words, the impact and the place, while it is
 * open and not yet acknowledged. The parties, the dates and the reason stay as raised, so the
 * record of who held up whom and since when cannot be rewritten.
 */
import type { EditBlockerRequest } from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { BlockerAccess } from './blocker.access.js';
import {
  blockerForbidden,
  blockerNotFound,
  notOpen,
  referenceInvalid,
  stateConflict,
} from './blocker.errors.js';
import { holderHasActed, mayEdit, stateAllowsEdit } from './blocker.lifecycle.rules.js';
import type { Blocker, BlockerViewer } from './blocker.model.js';
import type { BlockerChange, BlockerRepository } from './blocker.repository.js';
import { may } from './blocker.visibility.js';

export interface BlockerEditingDependencies {
  readonly repository: BlockerRepository;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

export class BlockerEditing {
  private readonly access: BlockerAccess;

  constructor(private readonly deps: BlockerEditingDependencies) {
    this.access = new BlockerAccess(deps.repository);
  }

  async edit(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    blockerId: string,
    expectedRowVersion: number,
    patch: EditBlockerRequest,
  ): Promise<Blocker> {
    const { repository, moneyGuard } = this.deps;
    const { projectId } = viewer;
    const { standing, visibility } = await this.access.authorise(tx, viewer);
    const blocker = await repository.lockVisible(tx, projectId, visibility, blockerId);
    if (blocker === null) throw blockerNotFound();
    const path =
      blocker.locationId === null
        ? null
        : await repository.placePath(tx, projectId, blocker.locationId);
    // Who may comes first: the state is reported only to whoever could have edited it.
    if (!mayEdit(blocker, viewer, standing, path)) throw blockerForbidden();
    assertRowVersionMatches(expectedRowVersion, blocker.rowVersion);
    if (blocker.status !== 'open') throw notOpen('edit');
    const hasActed = holderHasActed(await repository.history(tx, projectId, blockerId));
    if (!stateAllowsEdit(blocker, hasActed)) throw stateConflict('edit');
    moneyGuard.checkAll({
      titleEn: patch.titleEn ?? undefined,
      titleAr: patch.titleAr ?? undefined,
      description: patch.description ?? undefined,
    });
    this.assertStillWhole(blocker, patch);
    await this.assertPlace(tx, viewer, blocker, patch.locationId);
    await this.write(tx, viewer, blocker, patch);
    this.deps.logger.info({ projectId, blockerId, changed: Object.keys(patch) }, 'Blocker edited');
    return repository.findStored(tx, projectId, blockerId);
  }

  private assertStillWhole(blocker: Blocker, patch: EditBlockerRequest): void {
    const next = { ...blocker, ...patch };
    if (next.titleEn === null && next.titleAr === null) {
      throw new RequestValidationError([
        { path: 'titleEn', message: 'A title in English or Arabic is required.' },
      ]);
    }
    if (next.locationId === null && next.wbsNodeId === null) {
      throw new RequestValidationError([
        { path: 'locationId', message: 'A location or an activity is required.' },
      ]);
    }
  }

  /** A new place must exist and be one where the caller may edit. */
  private async assertPlace(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    blocker: Blocker,
    locationId: string | null | undefined,
  ): Promise<void> {
    if (locationId === undefined || locationId === blocker.locationId) return;
    let locationPath: string | null = null;
    if (locationId !== null) {
      locationPath = await this.deps.repository.locationPath(tx, viewer.projectId, locationId);
      if (locationPath === null) throw referenceInvalid('locationId');
    }
    if (!may(viewer, 'blocker:edit', { locationPath, discipline: blocker.discipline })) {
      throw blockerForbidden();
    }
  }

  private async write(
    tx: TenantTransaction,
    { principal, projectId }: BlockerViewer,
    blocker: Blocker,
    patch: EditBlockerRequest,
  ): Promise<void> {
    const { repository, audit, clock } = this.deps;
    const at = clock.now();
    const { userId, tenantId } = principal;
    const { estimatedDelayDays, ...rest } = patch;
    // The request schema has no `undefined` values: an absent field is an absent key.
    const changes = {
      ...rest,
      ...(estimatedDelayDays === undefined
        ? {}
        : { estimatedDelayDays: estimatedDelayDays?.toFixed(1) ?? null }),
    } as Partial<BlockerChange>;
    await repository.change(tx, projectId, blocker, {
      ...changes,
      updatedBy: userId,
      updatedAt: at,
    });
    await repository.recordUpdate(tx, {
      tenantId,
      projectId,
      blockerId: blocker.id,
      // The history's kind for a change that moves nothing.
      kind: 'note',
      statusBefore: blocker.status,
      statusAfter: blocker.status,
      clearDateBefore: blocker.expectedClearDate,
      clearDateAfter: blocker.expectedClearDate,
      byUserId: userId,
      at,
    });
    const before = Object.fromEntries(
      Object.keys(patch).map((key) => [key, blocker[key as keyof EditBlockerRequest]]),
    );
    await audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: 'blocker.edited',
      recordType: 'blocker',
      recordId: blocker.id,
      before,
      after: patch,
    });
  }
}
