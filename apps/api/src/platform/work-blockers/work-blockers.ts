/**
 * The open blockers on pieces of work, for a module that shows them without needing the register.
 * The module that keeps blockers registers at start; on an installation without it there are none.
 */
import { Module } from '@nestjs/common';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export interface WorkBlocker {
  readonly id: string;
  readonly ref: string;
  readonly wbsNodeId: string;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
}

/** Who asks: the register applies this person's permission and what their company may see. */
export interface WorkViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

/** The open blockers on any of these WBS nodes that the viewer may see, by reference. */
export type WorkBlockerSource = (
  tx: TenantTransaction,
  viewer: WorkViewer,
  wbsNodeIds: readonly string[],
) => Promise<readonly WorkBlocker[]>;

export class WorkBlockers {
  private source: WorkBlockerSource | undefined;

  register(source: WorkBlockerSource): void {
    if (this.source !== undefined) throw new Error('Two sources of the blockers on work.');
    this.source = source;
  }

  readonly openOn: WorkBlockerSource = async (tx, viewer, wbsNodeIds) =>
    this.source === undefined ? [] : this.source(tx, viewer, wbsNodeIds);
}

/** One registry for the application: the register of blockers and those that show them. */
@Module({
  providers: [{ provide: WorkBlockers, useFactory: () => new WorkBlockers() }],
  exports: [WorkBlockers],
})
export class WorkBlockersModule {}
