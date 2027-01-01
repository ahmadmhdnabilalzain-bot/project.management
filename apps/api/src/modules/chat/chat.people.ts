/** The people of the project as chat sees them: who holds a seat now, and who may use chat. */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { ChatPerson } from '@pm/contracts';
import { isCompanyOnlyRole, ROLE_GRANTS, ROLE_IDS, type RoleId } from '@pm/policy';
import {
  organisations,
  participants,
  projectMemberRoles,
  projectMembers,
  users,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export interface ProjectPerson extends ChatPerson {
  readonly participantId: string;
}

const columns = {
  userId: users.id,
  name: users.displayName,
  organisationName: organisations.legalNameEn,
  organisationNameAr: organisations.legalNameAr,
  partyType: participants.partyType,
  participantId: participants.id,
  memberId: projectMembers.id,
  participantStatus: participants.status,
  accessMode: participants.accessMode,
  seatEnded: projectMembers.deletedAt,
  userEnded: users.deletedAt,
};

function personRows(tx: TenantTransaction, projectId: string, userIds?: readonly string[]) {
  return tx
    .select(columns)
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .innerJoin(participants, eq(participants.id, projectMembers.participantId))
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        userIds === undefined ? isNull(projectMembers.deletedAt) : inArray(users.id, [...userIds]),
      ),
    );
}

type PersonRow = Awaited<ReturnType<typeof personRows>>[number];

/** A suspended company still reads, and is told of what it may read (RULINGS). */
const mayRead = (row: PersonRow): boolean =>
  row.seatEnded === null &&
  row.userEnded === null &&
  (row.participantStatus === 'active' || row.participantStatus === 'suspended') &&
  row.accessMode === 'user';

const isLive = (row: PersonRow): boolean => mayRead(row) && row.participantStatus === 'active';

const toPerson = (row: PersonRow): ProjectPerson => ({
  userId: row.userId,
  name: row.name,
  organisationName: row.organisationName,
  organisationNameAr: row.organisationNameAr,
  partyType: row.partyType,
  participantId: row.participantId,
});

/** As the request path reads a seat: a company's administrator role gives nothing on it. */
const chats = (roleKey: RoleId): boolean =>
  !isCompanyOnlyRole(roleKey) && ROLE_GRANTS[roleKey].permissions.includes('chat_message:create');

/** The roles that let a seat read and write messages. */
export const CHAT_ROLE_KEYS: readonly string[] = ROLE_IDS.filter(chats);

/** Everyone with a live seat whose role can read and write messages, in order of name. */
export function peopleWhoChat(tx: TenantTransaction, projectId: string): Promise<ProjectPerson[]> {
  return chattingPeople(tx, projectId, isLive);
}

/** Those who may read conversations, which includes people who can no longer write. */
export function peopleWhoReadChat(
  tx: TenantTransaction,
  projectId: string,
): Promise<ProjectPerson[]> {
  return chattingPeople(tx, projectId, mayRead);
}

async function chattingPeople(
  tx: TenantTransaction,
  projectId: string,
  counts: (row: PersonRow) => boolean,
): Promise<ProjectPerson[]> {
  const rows = (await personRows(tx, projectId)).filter(counts);
  if (rows.length === 0) return [];
  const roles = await tx
    .select({ memberId: projectMemberRoles.projectMemberId, roleKey: projectMemberRoles.roleKey })
    .from(projectMemberRoles)
    .where(
      inArray(
        projectMemberRoles.projectMemberId,
        rows.map((row) => row.memberId),
      ),
    );
  const able = new Set(
    roles.filter((r) => CHAT_ROLE_KEYS.includes(r.roleKey)).map((r) => r.memberId),
  );
  return rows
    .filter((row) => able.has(row.memberId))
    .map(toPerson)
    .sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
}

export interface Member {
  readonly userId: string;
  readonly participantId: string;
}

/**
 * The people of the given memberships, whether or not they can still be written to (`live`). A
 * member is a person acting for one company: a seat for another company is not them.
 */
export async function membersAsPeople(
  tx: TenantTransaction,
  projectId: string,
  members: readonly Member[],
): Promise<Map<string, ProjectPerson & { readonly live: boolean }>> {
  const found = new Map<string, ProjectPerson & { readonly live: boolean }>();
  if (members.length === 0) return found;
  const rows = await personRows(
    tx,
    projectId,
    members.map((member) => member.userId),
  );
  for (const member of members) {
    const seats = rows.filter(
      (row) => row.userId === member.userId && row.participantId === member.participantId,
    );
    const seat = seats.find(isLive) ?? seats[0];
    if (seat !== undefined) found.set(member.userId, { ...toPerson(seat), live: isLive(seat) });
  }
  return found;
}
