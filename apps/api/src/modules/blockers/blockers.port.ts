import { BLOCKER_SOURCE_TYPES, type BlockerSourceType } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { BlockerViewer, RaiseBlocker, RaisedBlocker } from './blocker.model.js';

/**
 * The one way another module reaches the register (leader ruling R8, design section 5). Every
 * method runs in the caller's transaction, opened with `withScope` for the viewer's project, and
 * applies the viewer's permission and the visibility contract. `resolve`, `listForActivity` and
 * `summary` arrive with their slice (M05-1a ships `raise` and `canView`).
 */
export abstract class Blockers {
  abstract raise(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    input: RaiseBlocker,
  ): Promise<RaisedBlocker>;

  /** The subset of `blockerIds` the viewer may see. */
  abstract canView(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    blockerIds: readonly string[],
  ): Promise<readonly string[]>;
}

/** May the viewer see this source record? Answered by the module that owns the record. */
export type SourceCheck = (
  tx: TenantTransaction,
  viewer: BlockerViewer,
  recordId: string,
) => Promise<boolean>;

/**
 * Each module that owns a source record type registers its check at start-up. A type with no
 * check is refused, like an attachment route with no parent resolver (fail closed). GRT source
 * types cannot be registered until `grt_blockers` exists, so their titles cannot reach the WSH
 * table.
 */
export class BlockerSources {
  private readonly checks = new Map<BlockerSourceType, SourceCheck>();

  register(type: BlockerSourceType, check: SourceCheck): void {
    if (BLOCKER_SOURCE_TYPES[type] === 'GRT') {
      // A GRT subject's blocker belongs in `grt_blockers`; the WSH table would show its title.
      throw new Error(
        `Blocker source "${type}" is GRT: it cannot be registered before grt_blockers.`,
      );
    }
    if (this.checks.has(type)) {
      throw new Error(`A blocker source check for "${type}" is already registered.`);
    }
    this.checks.set(type, check);
  }

  async canSee(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    type: BlockerSourceType,
    recordId: string,
  ): Promise<boolean> {
    // `type` comes from the request: only a registered function is ever called.
    const check = this.checks.get(type);
    return typeof check === 'function' ? check(tx, viewer, recordId) : false;
  }
}
