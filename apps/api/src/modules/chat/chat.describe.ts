/**
 * The content port of conversations: shown only to a member, on the seat they are a member with,
 * and only while their role chats. The other person's name, never a word of a message.
 */
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { chatConversations, chatMembers, projects } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { membersAsPeople, peopleWhoReadChat } from './chat.people.js';

const TYPE_LABELS = { en: 'Message', ar: 'رسالة' } as const;

async function conversationsOf(
  tx: TenantTransaction,
  projectId: string,
  userId: string,
  ids: readonly string[],
) {
  // Row security keeps this to the conversations of the caller's own seat.
  return tx
    .select({
      id: chatConversations.id,
      state: chatConversations.state,
      projectName: projects.name,
      otherUserId: chatMembers.userId,
      otherParticipantId: chatMembers.participantId,
    })
    .from(chatConversations)
    .innerJoin(projects, eq(projects.id, chatConversations.projectId))
    .innerJoin(
      chatMembers,
      and(eq(chatMembers.conversationId, chatConversations.id), ne(chatMembers.userId, userId)),
    )
    .where(
      and(
        eq(chatConversations.projectId, projectId),
        eq(chatConversations.kind, 'dm'),
        inArray(chatConversations.id, [...ids]),
        isNull(chatMembers.leftAt),
      ),
    );
}

export function describeChats(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (
    seat: SeatPrincipal,
    userId: string,
    ids: readonly string[],
    locale: 'en' | 'ar',
  ) =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const readers = await peopleWhoReadChat(tx, projectId);
      if (!readers.some((person) => person.userId === userId)) return [];
      const rows = await conversationsOf(tx, projectId, userId, ids);
      const others = await membersAsPeople(
        tx,
        projectId,
        rows.map((row) => ({ userId: row.otherUserId, participantId: row.otherParticipantId })),
      );
      return rows.map((row) => {
        const name = others.get(row.otherUserId)?.name ?? TYPE_LABELS[locale];
        const shown: RecordPresentation = {
          typeLabel: TYPE_LABELS[locale],
          reference: name,
          projectName: row.projectName,
          title: name,
          status: row.state,
          dueDate: null,
          // The project page until the chat screens exist (M21-4b).
          deepLink: `/projects/${projectId}`,
        };
        return [row.id, shown] as const;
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
      for (const [id, answer] of await within(seat, userId, ids, locale)) shown.set(id, answer);
    }
    return shown;
  };
}
