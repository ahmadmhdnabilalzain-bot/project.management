/**
 * Who hears of a visit's booking and of its period (L-061): the client side, the consultant and the
 * main contractor that hosts the visit. A title names no record and no company.
 */
import { authorityVisitNoticeDueV1 } from '@pm/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { participants, projectMembers } from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { may } from '../register/authority.access.js';
import { VISIT_RECORD_TYPE } from './inspection.repository.js';
import { authorityInspections } from './inspections.schema.js';

const CONSULTANT_AND_CLIENT: ReadonlySet<string> = new Set([
  'developer',
  'pmc',
  'lead_consultant',
  'supervision_consultant',
]);

const TITLES = {
  booked: {
    en: 'An authority visit was booked',
    ar: 'حُجزت زيارة لجهة حكومية',
  },
  window_open: {
    en: 'The period of an authority visit has opened',
    ar: 'بدأت فترة زيارة الجهة الحكومية',
  },
  window_ending: {
    en: 'The period of an authority visit is about to end',
    ar: 'فترة زيارة الجهة الحكومية على وشك الانتهاء',
  },
} as const;

function peopleOf(logger: Pick<EventLogger, 'warn'>): RecipientResolver {
  const seatOf = seatReader(logger);
  return async ({ tx, event }) => {
    const { tenantId, projectId, actor } = event.envelope;
    if (projectId === null) throw new Error('An authority event names no project.');
    const { inspection_id: id } = authorityVisitNoticeDueV1.payload.parse(event.payload);
    const [visit] = await tx
      .select({ hostOrgId: authorityInspections.hostOrgId })
      .from(authorityInspections)
      .where(and(eq(authorityInspections.projectId, projectId), eq(authorityInspections.id, id)));
    if (visit === undefined) return [];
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
      if (organisationId !== visit.hostOrgId && !CONSULTANT_AND_CLIENT.has(partyType)) continue;
      const seat = await seatOf(tx, { tenantId, userId, projectId });
      if (seat?.principal.orgId !== organisationId) continue;
      if (may({ principal: seat.principal, projectId }, 'authority_inspection:view')) {
        told.push({ userId, organisationId });
      }
    }
    return told;
  };
}

export function authorityVisitNotifications(logger: Pick<EventLogger, 'warn'>) {
  const recipients = peopleOf(logger);
  return (['booked', 'window_open', 'window_ending'] as const).map((notice) =>
    defineNotificationType({
      typeKey: `platform.authority_visit_${notice}`,
      class: 'outcome',
      urgency: 'normal',
      eventName: authorityVisitNoticeDueV1.type,
      params: {},
      messages: {
        en: { title: TITLES[notice].en },
        ar: { title: TITLES[notice].ar },
      },
      reason: 'participant',
      // One event carries the three notices: a type answers only for its own.
      recipients: (input) =>
        authorityVisitNoticeDueV1.payload.parse(input.event.payload).notice === notice
          ? recipients(input)
          : Promise.resolve([]),
      content: (event) => ({
        record: {
          type: VISIT_RECORD_TYPE,
          id: authorityVisitNoticeDueV1.payload.parse(event.payload).inspection_id,
        },
        params: {},
      }),
    }),
  );
}
