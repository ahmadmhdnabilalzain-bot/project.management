/**
 * Who hears of a direct message (ADR-0020, ADR-0015): the other person, unless they muted the
 * conversation. Never a word of it. The planner asks again whether each may still see it.
 */
import { and, eq, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { chatMessagePostedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { chatMembers, participants } from '../../platform/database/schema/index.js';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../platform/notifications/ports.js';

const recipientsOf =
  (database: ScopedDatabase): RecipientResolver =>
  async ({ event }) => {
    const { tenantId, projectId } = event.envelope;
    if (projectId === null) throw new Error('A message event names no project.');
    const payload = chatMessagePostedV1.payload.parse(event.payload);
    if (payload.kind !== 'dm') return [];
    // A conversation's rows are read by its members only, so they are read as the sender.
    const scope = {
      tenantId,
      projectId,
      userId: payload.senderUserId,
      participantId: payload.senderParticipantId,
    };
    return database.withScope(scope, (tx) =>
      tx
        .select({ userId: chatMembers.userId, organisationId: participants.organisationId })
        .from(chatMembers)
        .innerJoin(participants, eq(participants.id, chatMembers.participantId))
        .where(
          and(
            eq(chatMembers.conversationId, payload.conversationId),
            ne(chatMembers.userId, payload.senderUserId),
            isNull(chatMembers.leftAt),
            or(isNull(chatMembers.mutedUntil), lte(chatMembers.mutedUntil, sql`now()`)),
          ),
        ),
    );
  };

export const chatNotifications = (database: ScopedDatabase) => [
  defineNotificationType({
    typeKey: 'chat.dm',
    class: 'activity',
    urgency: 'normal',
    eventName: chatMessagePostedV1.type,
    params: {},
    messages: {
      en: { title: 'You have a new message' },
      ar: { title: 'لديكم رسالة جديدة' },
    },
    reason: 'recipient',
    recipients: recipientsOf(database),
    content: (event) => ({
      record: {
        type: 'chat_conversation',
        id: chatMessagePostedV1.payload.parse(event.payload).conversationId,
      },
      params: {},
    }),
  }),
];
