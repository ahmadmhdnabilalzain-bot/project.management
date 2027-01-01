/**
 * Who hears of what happens to a visit (L-061): the client side, the consultant, the main
 * contractor that hosts it and any company named, each person only if they may read visits.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { participants, projectMembers } from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { RecipientResolver } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { may } from '../register/authority.access.js';
import { authorityInspections } from './inspections.schema.js';

const CONSULTANT_AND_CLIENT: ReadonlySet<string> = new Set([
  'developer',
  'pmc',
  'lead_consultant',
  'supervision_consultant',
]);

interface About {
  readonly inspectionId: string;
  readonly alsoOrgIds?: readonly string[];
}

export function visitReaders(
  logger: Pick<EventLogger, 'warn'>,
  about: (payload: unknown) => About,
): RecipientResolver {
  const seatOf = seatReader(logger);
  return async ({ tx, event }) => {
    const { tenantId, projectId, actor } = event.envelope;
    if (projectId === null) throw new Error('An authority event names no project.');
    const { inspectionId, alsoOrgIds = [] } = about(event.payload);
    const [visit] = await tx
      .select({ hostOrgId: authorityInspections.hostOrgId })
      .from(authorityInspections)
      .where(
        and(
          eq(authorityInspections.projectId, projectId),
          eq(authorityInspections.id, inspectionId),
        ),
      );
    if (visit === undefined) return [];
    const named = new Set([visit.hostOrgId, ...alsoOrgIds]);
    const seated = await tx
      .select({
        userId: projectMembers.userId,
        organisationId: participants.organisationId,
        partyType: participants.partyType,
      })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .where(and(eq(projectMembers.projectId, projectId), isNull(projectMembers.deletedAt)))
      .orderBy(projectMembers.userId);
    const told: { userId: string; organisationId: string }[] = [];
    // In turn: the delivery holds one connection.
    for (const { userId, organisationId, partyType } of seated) {
      if (userId === actor.id) continue;
      if (!named.has(organisationId) && !CONSULTANT_AND_CLIENT.has(partyType)) continue;
      const seat = await seatOf(tx, { tenantId, userId, projectId });
      if (seat?.principal.orgId !== organisationId) continue;
      if (may({ principal: seat.principal, projectId }, 'authority_inspection:view')) {
        told.push({ userId, organisationId });
      }
    }
    return told;
  };
}
