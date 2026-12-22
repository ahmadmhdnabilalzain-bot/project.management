import {
  ParticipationRepository,
  principalFor,
  type SeatPrincipal,
} from '../auth-session/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';

export type SeatReader = (
  tx: TenantTransaction,
  who: { readonly tenantId: string; readonly userId: string; readonly projectId: string },
) => Promise<SeatPrincipal | null>;

/**
 * What a person may do on a project, read as a request of theirs would read it: the same seat,
 * roles and conditions, through the same mapping. `null` when the seat gives no access. A role
 * that cannot be applied is reported once per reader, as the request path reports it.
 */
export function seatReader(logger: Pick<EventLogger, 'warn'>): SeatReader {
  const participations = new ParticipationRepository();
  const reported = new Set<string>();
  return async (tx, { tenantId, userId, projectId }) => {
    const held = await participations.loadParticipation(tx, tenantId, userId, projectId);
    const seat = held === null ? null : principalFor(held);
    const roleKeys = (seat?.ignoredRoles ?? []).filter((key) => !reported.has(key));
    if (roleKeys.length > 0) {
      for (const key of roleKeys) reported.add(key);
      logger.warn(
        { roleKeys, tenantId, projectId },
        'Roles ignored: unknown key or conditions that cannot be applied',
      );
    }
    return seat;
  };
}
