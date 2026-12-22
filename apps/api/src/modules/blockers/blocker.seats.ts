import {
  locationIdsOf,
  type ParticipationRepository,
  principalFor,
  type SeatPrincipal,
} from '../auth-session/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * What a person may do on a project, read as a request of theirs would read it: the same seat,
 * roles and conditions, through the same mapping. `null` when the seat gives no access.
 */
export async function seatOf(
  participations: ParticipationRepository,
  tx: TenantTransaction,
  who: { readonly tenantId: string; readonly userId: string; readonly projectId: string },
): Promise<SeatPrincipal | null> {
  const { tenantId, userId, projectId } = who;
  const stored = await participations.findSeat(tx, tenantId, userId, projectId);
  if (stored === null) return null;
  const locationPaths = await participations.findLocationPaths(
    tx,
    projectId,
    locationIdsOf(stored.roles),
  );
  return principalFor({ ...stored, locationPaths });
}
