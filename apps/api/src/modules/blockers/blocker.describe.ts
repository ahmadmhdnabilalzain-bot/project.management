import { ParticipationRepository, type SeatPrincipal } from '../auth-session/index.js';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { DescribeRecords, RecordPresentation } from '../platform/notifications/ports.js';
import { BlockerAccess } from './blocker.access.js';
import type { Blocker } from './blocker.model.js';
import { BlockerRepository } from './blocker.repository.js';
import { seatOf } from './blocker.seats.js';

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
 * seat would show it to them now. A record ref names no project, so each project the reader is
 * seated on is asked, in the reader's own scope.
 */
export function describeBlockers(database: ScopedDatabase): DescribeRecords {
  const repository = new BlockerRepository();
  const participations = new ParticipationRepository();
  const access = new BlockerAccess(repository);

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
    const ids = refs.map((ref) => ref.id);
    const seats = await database.withTenant(tenantId, async (tx) => {
      const held: SeatPrincipal[] = [];
      for (const projectId of await repository.projectsOf(tx, userId)) {
        const seat = await seatOf(participations, tx, { tenantId, userId, projectId });
        if (seat?.principal.orgId === organisationId) held.push(seat);
      }
      return held;
    });
    const shown = new Map<string, RecordPresentation>();
    for (const seat of seats) {
      for (const [id, answer] of await within(seat, ids, locale)) shown.set(id, answer);
    }
    return shown;
  };
}
