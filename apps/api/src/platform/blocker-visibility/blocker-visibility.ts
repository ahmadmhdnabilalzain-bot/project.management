/**
 * Which blockers a viewer may see, for a module that refers to them without needing the register.
 * The module that keeps blockers registers at start; on an installation without it there are none.
 */
import { Module } from '@nestjs/common';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/** Who asks: the register applies this person's permission and what their company may see. */
export interface BlockerReader {
  readonly principal: Principal;
  readonly projectId: string;
}

export type BlockerVisibilitySource = (
  tx: TenantTransaction,
  reader: BlockerReader,
  blockerIds: readonly string[],
) => Promise<readonly string[]>;

export class BlockerVisibility {
  private source: BlockerVisibilitySource | undefined;

  register(source: BlockerVisibilitySource): void {
    if (this.source !== undefined) throw new Error('Two registers of blockers.');
    this.source = source;
  }

  /** The subset of `blockerIds` the reader may see. */
  readonly visibleTo: BlockerVisibilitySource = async (tx, reader, blockerIds) =>
    this.source === undefined || blockerIds.length === 0 ? [] : this.source(tx, reader, blockerIds);
}

/** One registry for the application: the register of blockers and those that refer to them. */
@Module({
  providers: [{ provide: BlockerVisibility, useFactory: () => new BlockerVisibility() }],
  exports: [BlockerVisibility],
})
export class BlockerVisibilityModule {}
