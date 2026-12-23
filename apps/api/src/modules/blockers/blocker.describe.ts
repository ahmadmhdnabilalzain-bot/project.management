import type { SeatPrincipal } from '../auth-session/index.js';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { DescribeRecords, RecordPresentation } from '../platform/notifications/ports.js';
import { BlockerAccess } from './blocker.access.js';
import type { Blocker } from './blocker.model.js';
import { BlockerRepository } from './blocker.repository.js';
import { seatReader } from '../platform/notifications/seat-reader.js';

const TYPE_LABELS = { en: 'Blocker', ar: 'عائق' } as const;

function presentation(
  blocker: Blocker,
  projectName: string,
  locale: 'en' | 'ar',
): RecordPresentation {
  const [first, second] =
    locale === 'ar' ? [blocker.titleAr, blocker.titleEn] : [blocker.titleEn, blocker.titleAr];
  return {
    typeLabel: TYPE_LABELS[locale],
    reference: blocker.ref,
    projectName,
    title: first ?? second ?? blocker.ref,
    status: blocker.status,
    dueDate: blocker.neededBy,
    deepLink: `/projects/${blocker.projectId}/blockers/${blocker.id}`,
  };
}

/**
 * The register's content port for notifications: a blocker is shown to a reader only if their own
 * seat would show it to them now. Each ref names the project of its notification, so one call
 * reads the seat and the scope of those projects only, once each. A ref without one shows nothing.
 */
export function describeBlockers(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const repository = new BlockerRepository();
  const access = new BlockerAccess(repository);
  const seatOf = seatReader(logger);

  const within = async (
    seat: SeatPrincipal,
    ids: readonly string[],
    locale: 'en' | 'ar',
  ): Promise<readonly (readonly [string, RecordPresentation])[]> =>
    database.withScope(seat.scope, async (tx) => {
      const viewer = { principal: seat.principal, projectId: seat.scope.projectId ?? '' };
      const standing = await access.standing(tx, viewer);
      if (standing === null) return [];
      const visibility = await access.visibilityFor(tx, viewer, standing);
      const found = await repository.findVisible(tx, viewer.projectId, visibility, ids);
      if (found.length === 0) return [];
      const name = await repository.projectName(tx, viewer.projectId);
      return found.map((blocker) => [blocker.id, presentation(blocker, name, locale)] as const);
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
