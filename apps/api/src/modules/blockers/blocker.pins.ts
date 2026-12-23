import type { PinRecordSource, PinViewer } from '../../platform/pins/pin-sources.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { BlockerAccess } from './blocker.access.js';
import type { Blocker } from './blocker.model.js';
import type { BlockerRepository } from './blocker.repository.js';

const CLOSED: readonly Blocker['status'][] = ['closed', 'cancelled'];

const isParty = (blocker: Blocker, orgId: string): boolean =>
  [blocker.ownerOrgId, blocker.blockedOrgId, blocker.blockingOrgId, blocker.proxyOrgId].includes(
    orgId,
  );

/**
 * Blockers on drawing pins: read as the register reads them, and pinned by a company that is a
 * party to the blocker.
 */
export function blockerPinSource(
  repository: BlockerRepository,
  access: BlockerAccess,
): PinRecordSource {
  async function visible(tx: TenantTransaction, viewer: PinViewer, ids: readonly string[]) {
    const standing = await access.standing(tx, viewer);
    if (standing === null) return { standing, rows: [] };
    const visibility = await access.visibilityFor(tx, viewer, standing);
    const rows = await repository.findVisible(tx, viewer.projectId, visibility, ids);
    return { standing, rows };
  }
  return {
    recordType: 'blocker',
    async read(tx, viewer, ids) {
      const { rows } = await visible(tx, viewer, ids);
      return new Map(
        rows.map((blocker) => [
          blocker.id,
          {
            reference: blocker.ref,
            titleEn: blocker.titleEn,
            titleAr: blocker.titleAr,
            closed: CLOSED.includes(blocker.status),
          },
        ]),
      );
    },
    async mayPin(tx, viewer, id) {
      const { standing, rows } = await visible(tx, viewer, [id]);
      const [blocker] = rows;
      return (
        standing?.active === true &&
        blocker !== undefined &&
        isParty(blocker, viewer.principal.orgId)
      );
    },
  };
}
