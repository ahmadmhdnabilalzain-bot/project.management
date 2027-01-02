import { decide } from '@pm/policy';
import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { projects } from '../../platform/database/schema/index.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { closeoutDueRequest, closeoutItem, closeoutWaiver } from './persistence/schema.js';

const TYPE_LABELS = { en: 'Handover item', ar: 'بند تسليم' } as const;

/** The content port of close-out items for notifications: shown only to who may read them now. */
export function describeCloseoutItems(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
  /** `waiver` or `dueRequest` when the ids are those records: each is told as its item. */
  idsOf: 'item' | 'waiver' | 'dueRequest' = 'item',
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const key = {
        item: closeoutItem.id,
        waiver: closeoutWaiver.id,
        dueRequest: closeoutDueRequest.id,
      }[idsOf];
      const selected = tx
        .selectDistinct({ id: key, item: closeoutItem, projectName: projects.name })
        .from(closeoutItem)
        .innerJoin(projects, eq(projects.id, closeoutItem.projectId))
        .leftJoin(closeoutWaiver, eq(closeoutWaiver.itemId, closeoutItem.id))
        .leftJoin(closeoutDueRequest, eq(closeoutDueRequest.itemId, closeoutItem.id));
      const rows = await selected.where(
        and(eq(closeoutItem.projectId, projectId), inArray(key, [...ids])),
      );
      const mayRead = (ownerOrgId: string) =>
        decide({
          principal: seat.principal,
          permission: 'closeout:view',
          resource: {
            tenantId: seat.principal.tenantId,
            projectId,
            ownerOrgId,
            resourceType: 'closeout_item',
            dimensions: 'none',
          },
        }).effect === 'allow';
      return rows
        .filter(({ item }) => mayRead(item.ownerOrgId))
        .map(({ id, item, projectName }) => {
          const title = locale === 'ar' ? (item.titleAr ?? item.titleEn) : item.titleEn;
          const presentation: RecordPresentation = {
            typeLabel: TYPE_LABELS[locale],
            reference: item.ref,
            projectName,
            title: title ?? item.titleAr ?? item.ref,
            status: item.status,
            dueDate: item.dueOn,
            deepLink: `/projects/${projectId}/handover`,
          };
          return [id ?? item.id, presentation] as const;
        });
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
