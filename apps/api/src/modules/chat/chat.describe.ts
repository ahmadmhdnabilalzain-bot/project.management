/**
 * The content port of conversations: shown only to a member, on the seat they are a member with,
 * and only while their role chats. A channel's name or the other person's, never a word of a message.
 */
import { and, eq, inArray, ne } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { chatConversations, chatMembers, projects } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { membersAsPeople, peopleWhoReadChat } from './chat.people.js';

const TYPE_LABELS = { en: 'Message', ar: 'رسالة' } as const;

// Row security keeps both queries to the conversations of the caller's own seat.
async function conversationsOf(tx: TenantTransaction, projectId: string, ids: readonly string[]) {
  return tx
    .select({
      id: chatConversations.id,
      kind: chatConversations.kind,
      title: chatConversations.title,
      state: chatConversations.state,
      projectName: projects.name,
    })
    .from(chatConversations)
    .innerJoin(projects, eq(projects.id, chatConversations.projectId))
    .where(
      and(eq(chatConversations.projectId, projectId), inArray(chatConversations.id, [...ids])),
    );
}

/** The name of the other person of each direct message. */
async function counterparts(
  tx: TenantTransaction,
  projectId: string,
  userId: string,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const rows = await tx
    .select({
      conversationId: chatMembers.conversationId,
      userId: chatMembers.userId,
      participantId: chatMembers.participantId,
    })
    .from(chatMembers)
    .where(and(inArray(chatMembers.conversationId, [...ids]), ne(chatMembers.userId, userId)));
  const people = await membersAsPeople(tx, projectId, rows);
  return new Map(
    rows.flatMap((row) => {
      const name = people.get(row.userId)?.name;
      return name === undefined ? [] : [[row.conversationId, name] as const];
    }),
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
      const rows = await conversationsOf(tx, projectId, ids);
      const direct = rows.filter((row) => row.kind === 'dm').map((row) => row.id);
      const names = await counterparts(tx, projectId, userId, direct);
      return rows.map((row) => {
        const name = row.title ?? names.get(row.id) ?? TYPE_LABELS[locale];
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
