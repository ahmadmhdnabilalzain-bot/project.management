/**
 * Who hears of a message on a record's thread (ADR-0020 D3a, ADR-0015): whoever raised the record
 * and whoever wrote in that thread before. An internal thread tells the writer's company alone.
 * Never a word of it; the planner asks the record's own describer whether each still sees it.
 */
import { and, eq, lt } from 'drizzle-orm';
import { chatThreadMessagePostedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { participants } from '../../platform/database/schema/index.js';
import type { DiscussableRecordType } from '../../platform/discussions/discussable-records.js';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../platform/notifications/ports.js';
import { findThread, tablesOf } from './chat.thread.repository.js';

const recipientsOf =
  (
    database: ScopedDatabase,
    byType: ReadonlyMap<string, DiscussableRecordType>,
  ): RecipientResolver =>
  async ({ event }) => {
    const { tenantId, projectId } = event.envelope;
    if (projectId === null) throw new Error('A thread message event names no project.');
    const payload = chatThreadMessagePostedV1.payload.parse(event.payload);
    const record = byType.get(payload.recordType);
    if (record === undefined) throw new Error(`Nobody follows records of "${payload.recordType}".`);
    const seat = { tenantId, projectId, userId: payload.senderUserId };
    const [sender] = await database.withScope(seat, (tx) =>
      tx
        .select({ organisationId: participants.organisationId })
        .from(participants)
        .where(eq(participants.id, payload.senderParticipantId)),
    );
    if (sender === undefined) return [];
    // Read as the sender: row security then opens their company's internal thread and no other.
    const scope = {
      ...seat,
      participantId: payload.senderParticipantId,
      partyOrgId: sender.organisationId,
    };
    return database.withScope(scope, async (tx) => {
      const tables = tablesOf(payload.scope);
      const thread = await findThread(tx, { tables, ...payload });
      if (thread === undefined) return [];
      const writers = await tx
        .selectDistinct({
          userId: tables.messages.senderUserId,
          organisationId: participants.organisationId,
        })
        .from(tables.messages)
        .innerJoin(participants, eq(participants.id, tables.messages.senderParticipantId))
        .where(and(eq(tables.messages.threadId, thread.id), lt(tables.messages.seq, payload.seq)));
      const raiser = await record.raisedBy(tx, payload.recordId);
      const followers = raiser === undefined ? writers : [...writers, raiser];
      const told = new Map(
        followers
          .filter((one) => one.userId !== payload.senderUserId)
          .filter(
            (one) => payload.scope === 'shared' || one.organisationId === sender.organisationId,
          )
          .map((one) => [one.userId, one]),
      );
      return [...told.values()];
    });
  };

export const chatThreadNotifications = (
  database: ScopedDatabase,
  records: readonly DiscussableRecordType[],
) =>
  defineNotificationType({
    typeKey: 'chat.record_message',
    class: 'activity',
    urgency: 'normal',
    eventName: chatThreadMessagePostedV1.type,
    params: {},
    messages: {
      en: { title: 'A new message on a record you follow' },
      ar: { title: 'رسالة جديدة في سجل تتابعونه' },
    },
    reason: 'recipient',
    recipients: recipientsOf(database, new Map(records.map((one) => [one.recordType, one]))),
    content: (event) => {
      const { recordType, recordId } = chatThreadMessagePostedV1.payload.parse(event.payload);
      return { record: { type: recordType, id: recordId }, params: {} };
    },
  });
