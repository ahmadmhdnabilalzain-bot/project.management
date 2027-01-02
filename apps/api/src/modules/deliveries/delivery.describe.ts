import type { SeatPrincipal } from '../auth-session/index.js';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { DescribeRecords, RecordPresentation } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { deliveryScope, may } from './delivery.access.js';
import { DeliveryRepository, type DeliveryRow } from './delivery.repository.js';

const TYPE_LABELS = { en: 'Delivery', ar: 'توريد' } as const;

function presentation(
  row: DeliveryRow,
  projectName: string,
  locale: 'en' | 'ar',
): RecordPresentation {
  return {
    typeLabel: TYPE_LABELS[locale],
    reference: row.ref,
    projectName,
    title: row.supplierName,
    status: row.status,
    dueDate: null,
    deepLink: `/projects/${row.projectId}/deliveries/${row.id}`,
  };
}

/** The delivery log's content port for notices: shown only to a reader who sees the delivery now. */
export function describeDeliveries(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const repository = new DeliveryRepository();
  const seatOf = seatReader(logger);

  const within = async (
    seat: SeatPrincipal,
    ids: readonly string[],
    locale: 'en' | 'ar',
  ): Promise<readonly (readonly [string, RecordPresentation])[]> =>
    database.withScope(seat.scope, async (tx) => {
      const caller = { principal: seat.principal, projectId: seat.scope.projectId ?? '' };
      if (!may(caller, 'delivery:view')) return [];
      const name = await repository.projectName(tx, caller.projectId);
      const scope = deliveryScope(seat.principal);
      const shown: (readonly [string, RecordPresentation])[] = [];
      // In turn: the transaction holds one connection.
      for (const id of ids) {
        const row = await repository.find(tx, caller.projectId, id, scope);
        if (row !== null) shown.push([row.id, presentation(row, name, locale)]);
      }
      return shown;
    });

  return async ({ tenantId, userId, organisationId, locale }, refs) => {
    const asked = new Map<string, string[]>();
    for (const { id, projectId } of refs) {
      if (projectId) asked.set(projectId, [...(asked.get(projectId) ?? []), id]);
    }
    const shown = new Map<string, RecordPresentation>();
    if (asked.size === 0) return shown;
    const seats = await database.withTenant(tenantId, async (tx) => {
      const held: { seat: SeatPrincipal; ids: readonly string[] }[] = [];
      for (const [projectId, ids] of asked) {
        const seat = await seatOf(tx, { tenantId, userId, projectId });
        if (seat?.principal.orgId === organisationId) held.push({ seat, ids });
      }
      return held;
    });
    for (const { seat, ids } of seats) {
      for (const [id, answer] of await within(seat, ids, locale)) shown.set(id, answer);
    }
    return shown;
  };
}
