/** Conversations and memberships. Row security shows the caller their own only. */
import { randomUUID } from 'node:crypto';
import type { ChatPerson } from '@pm/contracts';
import { and, eq, inArray, isNull, ne, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  chatCompanyWindows,
  chatConversations,
  chatMembers,
  chatMessages,
  organisations,
  participants,
  projectMemberRoles,
  projectMembers,
  users,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { CompanyWindow } from './chat.history.js';
import type { ChatViewer } from './chat.model.js';
import { CHAT_ROLE_KEYS } from './chat.people.js';

export type ConversationRow = typeof chatConversations.$inferSelect;

export interface MyConversation {
  readonly conversation: ConversationRow;
  readonly lastReadSeq: number;
  readonly history: readonly CompanyWindow[];
  /** The other person of a direct message, as they stand now; `null` for a channel. */
  readonly counterpart: Counterpart | null;
  /** A channel may hold its reader silent (ADR-0005 Amendment 10); `true` for a direct message. */
  readonly takesMyWriting: boolean;
  /** Where the conversation stands in the list, as its cursor carries it. */
  readonly position: string;
  /** The last message the reader's company may see; `null` when there is none. */
  readonly lastShownAt: string | null;
}

export interface Counterpart extends ChatPerson {
  /** They can still be written to: their seat, role, account and company all allow it. */
  readonly live: boolean;
}

/** A person in one company: who a direct message belongs to, so a move opens a new one. */
export interface Seat {
  readonly userId: string;
  readonly participantId: string;
}

/** The two seats in a stable order; the database holds the same shape. */
export const dmKeyOf = (a: Seat, b: Seat): string =>
  [a, b]
    .map(({ userId, participantId }) => `${userId}:${participantId}`)
    .sort()
    .join('|');

const mine = (viewer: ChatViewer) =>
  and(
    eq(chatMembers.conversationId, chatConversations.id),
    eq(chatMembers.userId, viewer.userId),
    isNull(chatMembers.leftAt),
  );

const otherMember = alias(chatMembers, 'other_member');

/**
 * When the last message the reader's company may see was written. Row security keeps the others out
 * of the subquery, so neither the order nor the date of a conversation tells that one exists.
 */
const lastShown = sql`(
  select ${chatMessages.createdAt} from ${chatMessages}
   where ${chatMessages.tenantId} = ${chatConversations.tenantId}
     and ${chatMessages.conversationId} = ${chatConversations.id}
   order by ${chatMessages.seq} desc limit 1
)`;

const instant = (value: SQL) =>
  sql<string>`to_char(${value} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** The last message, or the beginning of a conversation that has none. */
const activity = sql`coalesce(${lastShown}, ${chatConversations.createdAt})`;
const position = instant(activity);

/**
 * A person's seat for that company: live if any row of it is, and writing if the role on a live row
 * still lets them read and write messages.
 */
const seatState = sql`(
  select bool_or(${projectMembers.deletedAt} is null) as live,
         bool_or(${projectMembers.deletedAt} is null and exists (
           select 1 from ${projectMemberRoles}
            where ${projectMemberRoles.tenantId} = ${projectMembers.tenantId}
              and ${projectMemberRoles.projectMemberId} = ${projectMembers.id}
              and ${inArray(projectMemberRoles.roleKey, [...CHAT_ROLE_KEYS])}
         )) as writes
    from ${projectMembers}
   where ${projectMembers.tenantId} = ${otherMember.tenantId}
     and ${projectMembers.projectId} = ${otherMember.projectId}
     and ${projectMembers.userId} = ${otherMember.userId}
     and ${projectMembers.participantId} = ${otherMember.participantId}
) as "seat"`;

/** The windows of the reader's company, for what is unread and what is kept from them. */
const historyOf = (viewer: ChatViewer) => sql<CompanyWindow[]>`(
  select coalesce(jsonb_agg(jsonb_build_object(
      'fromSeq', ${chatCompanyWindows.fromSeq}, 'fromAt', ${chatCompanyWindows.fromAt},
      'toSeq', ${chatCompanyWindows.toSeq}, 'toAt', ${chatCompanyWindows.toAt})), '[]')
    from ${chatCompanyWindows}
   where ${chatCompanyWindows.tenantId} = ${chatConversations.tenantId}
     and ${chatCompanyWindows.conversationId} = ${chatConversations.id}
     and ${chatCompanyWindows.participantId} = ${viewer.participantId}
)`;

/** One statement for any number of conversations: theirs, and who is on the other side. */
function myConversations(tx: TenantTransaction, viewer: ChatViewer) {
  return tx
    .select({
      conversation: chatConversations,
      lastReadSeq: chatMembers.lastReadSeq,
      position,
      lastShownAt: sql<string | null>`${instant(lastShown)}`,
      history: historyOf(viewer),
      takesMyWriting: sql<boolean>`case when ${chatConversations.kind} = 'channel'
        then chat_channel_takes_writing(${chatConversations.id}) else true end`,
      userId: users.id,
      name: users.displayName,
      organisationName: organisations.legalNameEn,
      organisationNameAr: organisations.legalNameAr,
      partyType: participants.partyType,
      live: sql<boolean>`"seat".writes and ${users.deletedAt} is null
        and ${participants.status} = 'active' and ${participants.accessMode} = 'user'`,
      seated: sql<boolean | null>`"seat".live`,
    })
    .from(chatConversations)
    .innerJoin(chatMembers, mine(viewer))
    .leftJoin(
      otherMember,
      and(
        eq(chatConversations.kind, 'dm'),
        eq(otherMember.conversationId, chatConversations.id),
        ne(otherMember.userId, viewer.userId),
      ),
    )
    .leftJoin(users, eq(users.id, otherMember.userId))
    .leftJoin(participants, eq(participants.id, otherMember.participantId))
    .leftJoin(organisations, eq(organisations.id, participants.organisationId))
    .leftJoinLateral(seatState, sql`true`);
}

type Row = Awaited<ReturnType<typeof myConversations>>[number];

function toMine(row: Row): MyConversation {
  const { conversation, lastReadSeq, userId, name, organisationName, partyType } = row;
  // No seat row at all: the person is not shown, as for anyone never on the project.
  const known =
    row.seated !== null &&
    userId !== null &&
    name !== null &&
    organisationName !== null &&
    partyType !== null;
  return {
    conversation,
    lastReadSeq,
    position: row.position,
    lastShownAt: row.lastShownAt === null ? null : new Date(row.lastShownAt).toISOString(),
    history: row.history,
    takesMyWriting: row.takesMyWriting,
    counterpart: known
      ? {
          userId,
          name,
          organisationName,
          organisationNameAr: row.organisationNameAr,
          partyType,
          live: row.live,
        }
      : null,
  };
}

/** The newest first, from `after`; one more row than asked tells whether another page exists. */
export async function listMine(
  tx: TenantTransaction,
  viewer: ChatViewer,
  { limit, after }: { readonly limit: number; readonly after?: InstantPosition | undefined },
): Promise<MyConversation[]> {
  const past =
    after === undefined
      ? undefined
      : sql`(${activity} < ${after.at}::timestamptz
          or (${activity} = ${after.at}::timestamptz and ${chatConversations.id} > ${after.id}))`;
  const rows = await myConversations(tx, viewer)
    .where(past)
    .orderBy(sql`${activity} desc`, chatConversations.id)
    .limit(limit + 1);
  return rows.map(toMine);
}

export async function findMine(
  tx: TenantTransaction,
  viewer: ChatViewer,
  conversationId: string,
): Promise<MyConversation | undefined> {
  const [row] = await myConversations(tx, viewer).where(eq(chatConversations.id, conversationId));
  return row && toMine(row);
}

export async function findMyDirectMessage(
  tx: TenantTransaction,
  viewer: ChatViewer,
  other: Seat,
): Promise<MyConversation | undefined> {
  const [row] = await myConversations(tx, viewer).where(
    eq(chatConversations.dmKey, dmKeyOf(viewer, other)),
  );
  return row && toMine(row);
}

/** Takes the conversation's row until the transaction ends: its counters are gapless. */
export async function lockConversation(
  tx: TenantTransaction,
  conversationId: string,
): Promise<ConversationRow | undefined> {
  const [row] = await tx
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.id, conversationId))
    .for('no key update');
  return row;
}

/** The founder's row goes in first, in its own statement, and admits the other person. */
export async function insertDirectMessage(
  tx: TenantTransaction,
  viewer: ChatViewer,
  other: Seat,
): Promise<string> {
  const id = randomUUID();
  const { tenantId, projectId, userId, participantId } = viewer;
  await tx.insert(chatConversations).values({
    id,
    tenantId,
    projectId,
    kind: 'dm',
    dmKey: dmKeyOf(viewer, other),
    createdBy: userId,
    createdByParticipantId: participantId,
  });
  const member = { tenantId, projectId, conversationId: id, addedBy: userId };
  await tx.insert(chatMembers).values({ ...member, userId, participantId });
  await tx
    .insert(chatMembers)
    .values({ ...member, userId: other.userId, participantId: other.participantId });
  return id;
}

/** Only ever forward: a late answer from another device takes nothing back. */
export async function markRead(
  tx: TenantTransaction,
  viewer: ChatViewer,
  conversationId: string,
  seq: number,
): Promise<void> {
  await tx
    .update(chatMembers)
    .set({ lastReadSeq: sql`greatest(${chatMembers.lastReadSeq}, ${seq})` })
    .where(
      and(
        eq(chatMembers.conversationId, conversationId),
        eq(chatMembers.userId, viewer.userId),
        isNull(chatMembers.leftAt),
      ),
    );
}
