/** Project channels and who is in them (ADR-0020 D3). Nobody is added that was not named. */
import type { ChatConversation, ChatMemberListResponse } from '@pm/contracts';
import { canStartConversation, chatSideOf } from '@pm/policy';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { refuseAmountsTheReadersMayNotSee } from './chat.amounts.js';
import {
  insertChannel,
  insertMember,
  markLeft,
  markReturned,
  type MemberRow,
  memberRows,
  presentMembers,
  type Role,
  setRole,
} from './chat.channel.repository.js';
import type { ChatConversations } from './chat.conversations.js';
import {
  chatNotFound,
  chatOwnCompanyOnly,
  chatTargetInvalid,
  partyNotReachable,
} from './chat.errors.js';
import { newChannelLimits, takeFromLimits } from './chat.limits.js';
import type { ChatViewer } from './chat.model.js';
import { membersAsPeople, peopleWhoChat, type ProjectPerson } from './chat.people.js';
import { callerParty, partyOf } from './chat.reach.js';
import { findMine, lockConversation } from './chat.repository.js';

export interface ChannelDeps {
  readonly conversations: ChatConversations;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: () => Date;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
}

export class ChatChannels {
  constructor(private readonly deps: ChannelDeps) {}

  async create(
    tx: TenantTransaction,
    viewer: ChatViewer,
    title: string,
    memberIds: readonly string[],
  ): Promise<ChatConversation> {
    const named = new Set(memberIds);
    named.delete(viewer.userId);
    // In one order, whoever names them.
    const targets = await this.reachable(tx, viewer, [...named].sort());
    await takeFromLimits(tx, viewer, newChannelLimits(viewer.userId), this.deps.clock());
    const id = await insertChannel(tx, viewer, title);
    // Every row before the first audit record: an admission takes the person's seat lock, and an
    // audit record takes the tenant's, which is then held until the end.
    for (const target of targets) await insertMember(tx, viewer, id, target, 'member');
    await this.assertTitleFits(tx, id, title);
    await this.log(tx, viewer, id, 'chat.conversation_created', { kind: 'channel' });
    for (const target of targets) {
      await this.log(tx, viewer, id, 'chat.member_added', { userId: target.userId });
    }
    return this.deps.conversations.get(tx, viewer, id);
  }

  /** The members, and what the caller may change about them. */
  async members(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
  ): Promise<ChatMemberListResponse> {
    if ((await findMine(tx, viewer, conversationId)) === undefined) throw chatNotFound();
    const { rows, people } = await this.present(tx, viewer, conversationId);
    const administers = rows.some((row) => row.userId === viewer.userId && row.role === 'admin');
    const ownCompanyOnly = isOwnCompanyOnly(viewer, people);
    const inReach = (participantId: string): boolean =>
      !ownCompanyOnly || participantId === viewer.participantId;
    const items = rows
      .flatMap((row) => {
        const person = people.get(row.userId);
        if (person === undefined) return [];
        const { participantId: _seat, live, ...shown } = person;
        const mayRemove = administers && row.userId !== viewer.userId && inReach(row.participantId);
        return [{ ...shown, role: row.role, active: live, mayRemove }];
      })
      .sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
    const addable = administers
      ? (await this.deps.conversations.recipientsWithSeats(tx, viewer))
          .filter((one) => !people.has(one.userId) && inReach(one.participantId))
          .map(({ participantId: _seat, ...person }) => person)
      : [];
    // Only somebody who may change members needs to be told the limit on it.
    return { items, addable, ownCompanyOnly: administers && ownCompanyOnly };
  }

  private async present(tx: TenantTransaction, viewer: ChatViewer, conversationId: string) {
    const rows = await presentMembers(tx, conversationId);
    return { rows, people: await membersAsPeople(tx, viewer.projectId, rows) };
  }

  private async assertInReach(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
    participantId: string | undefined,
  ): Promise<void> {
    if (participantId === undefined || participantId === viewer.participantId) return;
    const { people } = await this.present(tx, viewer, conversationId);
    if (isOwnCompanyOnly(viewer, people)) throw chatOwnCompanyOnly();
  }

  /** Adds the person, brings them back, or sets their role. Repeating it changes nothing. */
  async put(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
    userId: string,
    role: Role,
  ): Promise<ChatMemberListResponse> {
    const title = await this.channel(tx, viewer, conversationId);
    const rows = await memberRows(tx, conversationId, userId);
    const present = rows.find((row) => !row.left);
    const seat = (await peopleWhoChat(tx, viewer.projectId)).find((one) => one.userId === userId);
    // A person whose seat is now another company's joins again, on a row of that seat.
    const moved = seat !== undefined && seat.participantId !== present?.participantId;
    await this.assertInReach(tx, viewer, conversationId, (seat ?? present)?.participantId);
    if (present === undefined || moved) {
      await this.admit(tx, viewer, conversationId, { userId, role, rows });
      // Whoever joins reads the title.
      await this.assertTitleFits(tx, conversationId, title);
    } else if (present.role !== role) {
      await setRole(tx, conversationId, userId, role);
      await this.log(tx, viewer, conversationId, 'chat.member_role_changed', { userId, role });
    }
    return this.members(tx, viewer, conversationId);
  }

  private async admit(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
    {
      userId,
      role,
      rows,
    }: { readonly userId: string; readonly role: Role; readonly rows: readonly MemberRow[] },
  ): Promise<void> {
    const [target] = await this.reachable(tx, viewer, [userId]);
    if (target === undefined) throw chatTargetInvalid();
    // The row of the seat they had stays, as history.
    await markLeft(tx, conversationId, userId, this.deps.clock());
    if (rows.some((row) => row.participantId === target.participantId)) {
      await markReturned(tx, conversationId, target);
      if (role === 'admin') await setRole(tx, conversationId, userId, role);
    } else {
      await insertMember(tx, viewer, conversationId, target, role);
    }
    await this.log(tx, viewer, conversationId, 'chat.member_added', { userId, role });
  }

  /** Leaving, or taking somebody out. Somebody who is not in it is already out. */
  async remove(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
    userId: string,
  ): Promise<void> {
    await this.channel(tx, viewer, conversationId);
    const rows = await memberRows(tx, conversationId, userId);
    const present = rows.find((row) => !row.left);
    if (present === undefined) return;
    await this.assertInReach(tx, viewer, conversationId, present.participantId);
    // Written while the caller is still a member.
    await this.log(tx, viewer, conversationId, 'chat.member_removed', { userId });
    await markLeft(tx, conversationId, userId, this.deps.clock());
  }

  /** The title against everyone who is in the channel now; a refusal undoes the change. */
  private async assertTitleFits(
    tx: TenantTransaction,
    conversationId: string,
    title: string,
  ): Promise<void> {
    await refuseAmountsTheReadersMayNotSee(tx, this.deps.moneyGuard, {
      conversationId,
      fields: { title },
    });
  }

  /** The channel, locked, if the caller is in it; returns its title. */
  private async channel(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
  ): Promise<string> {
    // A change of members reads the next message number: the same lock as a send, and first, so
    // that neither waits on the other.
    await lockConversation(tx, conversationId);
    const found = await findMine(tx, viewer, conversationId);
    if (found?.conversation.kind !== 'channel') throw chatNotFound();
    // A channel always has one; none would be refused nothing.
    return found.conversation.title ?? '';
  }

  /** The named people as seats, if each exists and the caller may reach them. */
  private async reachable(
    tx: TenantTransaction,
    viewer: ChatViewer,
    userIds: readonly string[],
  ): Promise<ProjectPerson[]> {
    const people = new Map(
      (await peopleWhoChat(tx, viewer.projectId)).map((person) => [person.userId, person]),
    );
    const targets = userIds.map((userId) => {
      const person = people.get(userId);
      if (person === undefined) throw chatTargetInvalid();
      return person;
    });
    if (targets.length > 0) {
      const reach = canStartConversation(callerParty(viewer), targets.map(partyOf));
      if (!reach.allowed) throw partyNotReachable();
    }
    return targets;
  }

  private log(
    tx: TenantTransaction,
    viewer: ChatViewer,
    conversationId: string,
    action: string,
    after: Readonly<Record<string, string>>,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: viewer.userId,
      action,
      recordType: 'chat_conversation',
      recordId: conversationId,
      after,
    });
  }
}

/** Mirrors `chat_own_company_only` of the database, which refuses the change in any case. */
function isOwnCompanyOnly(
  viewer: ChatViewer,
  members: ReadonlyMap<string, { readonly partyType: string }>,
): boolean {
  const side = chatSideOf(viewer.principal.partyTypeId);
  if (side === 'client' || side === 'consultant') return false;
  return [...members.values()].some((member) => chatSideOf(member.partyType) === 'client');
}
