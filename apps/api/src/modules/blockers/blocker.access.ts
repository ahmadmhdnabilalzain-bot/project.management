import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { blockerNotFound } from './blocker.errors.js';
import type { BlockerViewer } from './blocker.model.js';
import type { BlockerRepository } from './blocker.repository.js';
import {
  type BlockerVisibility,
  type Standing,
  standingOf,
  visibilityOf,
} from './blocker.visibility.js';

export interface Authorised {
  readonly standing: Standing;
  readonly visibility: BlockerVisibility;
}

/** What a caller is and what they may see on one project, read in their scoped transaction. */
export class BlockerAccess {
  constructor(private readonly repository: BlockerRepository) {}

  /** `null`: the organisation has no part in the project. */
  async standing(tx: TenantTransaction, viewer: BlockerViewer): Promise<Standing | null> {
    const members = await this.repository.members(tx, viewer.projectId, [viewer.principal.orgId]);
    return standingOf(members.filter((member) => member.accessMode === 'user'));
  }

  /** The standing of a caller with a part in the project, else `404`. */
  async requireStanding(tx: TenantTransaction, viewer: BlockerViewer): Promise<Standing> {
    const standing = await this.standing(tx, viewer);
    if (standing === null) throw blockerNotFound();
    return standing;
  }

  /** What the caller may see, or null for one with no part in the project. */
  async reachOf(tx: TenantTransaction, viewer: BlockerViewer): Promise<BlockerVisibility | null> {
    const standing = await this.standing(tx, viewer);
    return standing === null ? null : this.visibilityFor(tx, viewer, standing);
  }

  async visibilityFor(
    tx: TenantTransaction,
    viewer: BlockerViewer,
    standing: Standing,
  ): Promise<BlockerVisibility> {
    const reach = { orgId: viewer.principal.orgId, oversees: standing.oversees };
    const places = await this.repository.placesWithin(
      tx,
      viewer.projectId,
      reach.orgId,
      reach.oversees,
    );
    return visibilityOf(viewer, reach, places);
  }

  /** The standing and the visibility of a caller with a part in the project, else `404`. */
  async authorise(tx: TenantTransaction, viewer: BlockerViewer): Promise<Authorised> {
    const standing = await this.requireStanding(tx, viewer);
    return { standing, visibility: await this.visibilityFor(tx, viewer, standing) };
  }
}
