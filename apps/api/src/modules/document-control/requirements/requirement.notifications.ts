/**
 * Who hears that requirements were issued (design M23 section 2.2): the people of the client and of
 * the main contractor who may read them, never the one who issued.
 */
import { requirementIssuedV1 } from '@pm/contracts';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../../platform/notifications/ports.js';
import { peopleOfCompany } from '../rfis/rfi.people.js';
import { mayOnSomeSubmittal } from '../submittals/submittal.resource.js';

const TOLD_PARTY_TYPES = ['developer', 'main_contractor'];

const recipients: RecipientResolver = async ({ tx, event }) => {
  const { tenantId, projectId, actor } = event.envelope;
  if (projectId === null) throw new Error('A requirement event names no project.');
  const companies = await tx
    .selectDistinct({ organisationId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        inArray(participants.partyType, TOLD_PARTY_TYPES),
        eq(participants.status, 'active'),
        isNull(participants.deletedAt),
      ),
    );
  const told = [];
  for (const { organisationId } of companies) {
    const people = await peopleOfCompany(tx, { tenantId, projectId, organisationId });
    told.push(
      ...people
        .filter((principal) => principal.userId !== actor.id)
        .filter((principal) => mayOnSomeSubmittal(principal, projectId, 'requirement:view'))
        .map(({ userId }) => ({ userId, organisationId })),
    );
  }
  return told;
};

export const requirementIssuedNotification = defineNotificationType({
  typeKey: 'requirement.issued',
  class: 'activity',
  urgency: 'normal',
  eventName: requirementIssuedV1.type,
  params: {},
  messages: {
    en: { title: 'Requirements were issued' },
    ar: { title: 'صدرت متطلبات' },
  },
  reason: 'participant',
  recipients,
  content: (event) => ({
    record: {
      type: 'requirement_system',
      id: requirementIssuedV1.payload.parse(event.payload).system_id,
    },
    params: {},
  }),
});
