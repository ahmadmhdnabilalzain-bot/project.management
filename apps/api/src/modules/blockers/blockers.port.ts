import { BLOCKER_SOURCE_TYPES, type BlockerSourceType, type BlockerSummary } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { BlockerViewer, RaiseBlocker, RaisedBlocker } from './blocker.model.js';
import type { ActivityBlocker, ActivityQuery } from './blocker.overview.js';
import type { SummaryQuestion } from './blocker.service.js';

/**
 * The one way another module reaches the register (leader ruling R8, design section 5). Every
 * method runs in the caller's transaction, opened with `withScope` for the viewer's project, and
 * applies the viewer's permission and the visibility contract. `resolve` arrives with the first
 * source module that clears a blocker.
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

  /** Counts of the open blockers the viewer may see. */
  abstract summary(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    question: SummaryQuestion,
  ): Promise<BlockerSummary>;

  /** At most 100 blockers on a place or an activity, the most urgent first. */
  abstract listForActivity(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    query: ActivityQuery,
  ): Promise<readonly ActivityBlocker[]>;
}

/** What the register takes from a source record. */
export interface SourceRecord {
  /** The record's discipline code, or `null` when it has none. */
  readonly discipline: string | null;
}

/**
 * The source record as the viewer sees it, or `null` when they may not see it. Answered by the
 * module that owns the record.
 */
export type SourceCheck = (
  tx: TenantTransaction,
  viewer: BlockerViewer,
  recordId: string,
) => Promise<SourceRecord | null>;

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

  async view(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    type: BlockerSourceType,
    recordId: string,
  ): Promise<SourceRecord | null> {
    // `type` comes from the request: only a registered function is ever called.
    const check = this.checks.get(type);
    return typeof check === 'function' ? check(tx, viewer, recordId) : null;
  }
}
