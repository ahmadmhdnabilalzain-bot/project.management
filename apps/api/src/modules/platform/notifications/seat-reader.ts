import {
  ParticipationRepository,
  principalFor,
  type SeatPrincipal,
} from '../../auth-session/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';

export type SeatReader = (
  tx: TenantTransaction,
  who: { readonly tenantId: string; readonly userId: string; readonly projectId: string },
) => Promise<SeatPrincipal | null>;

/**
 * For a recipient resolver or a describer: what a person may do on a project, read as a request of
 * theirs would read it, with the same seat, roles and conditions. `null` when the seat gives no
 * access. A role that cannot be applied is reported on every read, as the request path reports it.
 */
export function seatReader(logger: Pick<EventLogger, 'warn'>): SeatReader {
  const participations = new ParticipationRepository();
  return async (tx, { tenantId, userId, projectId }) => {
    const held = await participations.loadParticipation(tx, tenantId, userId, projectId);
    const seat = held === null ? null : principalFor(held);
    if (seat !== null && seat.ignoredRoles.length > 0) {
      logger.warn(
        { roleKeys: seat.ignoredRoles, tenantId, projectId, userId },
        'Roles ignored: unknown key or conditions that cannot be applied',
      );
    }
    return seat;
  };
}
