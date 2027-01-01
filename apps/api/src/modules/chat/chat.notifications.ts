/**
 * Who hears of a message (ADR-0020, ADR-0015): the other members, unless they muted the
 * conversation. Never a word of it. The planner asks again whether each may still see it.
 */
import { and, eq, exists, gt, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { chatMessagePostedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import {
  chatCompanyWindows,
  chatMembers,
  participants,
} from '../../platform/database/schema/index.js';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../platform/notifications/ports.js';

const recipientsOf =
  (database: ScopedDatabase, kind: 'dm' | 'channel'): RecipientResolver =>
  async ({ event }) => {
    const { tenantId, projectId } = event.envelope;
    if (projectId === null) throw new Error('A message event names no project.');
    const payload = chatMessagePostedV1.payload.parse(event.payload);
    // One event, two types: each answers for its own kind of conversation.
    if (payload.kind !== kind) return [];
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
            // A company that joined after this message was written is not told of it.
            exists(
              tx
                .select({ one: sql`1` })
                .from(chatCompanyWindows)
                .where(
                  and(
                    eq(chatCompanyWindows.conversationId, chatMembers.conversationId),
                    eq(chatCompanyWindows.participantId, chatMembers.participantId),
                    lte(chatCompanyWindows.fromSeq, payload.seq),
                    or(isNull(chatCompanyWindows.toSeq), gt(chatCompanyWindows.toSeq, payload.seq)),
                  ),
                ),
            ),
            or(isNull(chatMembers.mutedUntil), lte(chatMembers.mutedUntil, sql`now()`)),
          ),
        ),
    );
  };

const TYPES = [
  {
    kind: 'dm',
    typeKey: 'chat.dm',
    title: { en: 'You have a new message', ar: 'لديكم رسالة جديدة' },
  },
  {
    kind: 'channel',
    typeKey: 'chat.channel_message',
    title: { en: 'A new message in a channel', ar: 'رسالة جديدة في إحدى القنوات' },
  },
] as const;

export const chatNotifications = (database: ScopedDatabase) =>
  TYPES.map(({ kind, typeKey, title }) =>
    defineNotificationType({
      typeKey,
      class: 'activity',
      urgency: 'normal',
      eventName: chatMessagePostedV1.type,
      params: {},
      messages: { en: { title: title.en }, ar: { title: title.ar } },
      reason: 'recipient',
      recipients: recipientsOf(database, kind),
      content: (event) => ({
        record: {
          type: 'chat_conversation',
          id: chatMessagePostedV1.payload.parse(event.payload).conversationId,
        },
        params: {},
      }),
    }),
  );
