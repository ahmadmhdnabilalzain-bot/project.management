/** Who is told of a message, through the route that writes it and the worker's own planner. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeChats } from '../src/modules/chat/chat.describe.js';
import { chatNotifications } from '../src/modules/chat/chat.notifications.js';
import {
  call,
  client,
  consultant,
  contractor,
  conversationOf,
  database,
  idOf,
  people,
  post,
  PROJECT,
  run,
  type Signed,
  signedIn,
  startChatSession,
  stopChatSession,
  TENANT,
} from './support/chat-session.js';
import { deliverChatNotices, noticesOf } from './support/chat-notices.js';

beforeAll(() => startChatSession());
afterAll(stopChatSession);

const feedOf = async (who: Signed) =>
  (await who.browser.request('GET', '/api/v1/me/notifications?language=en')).body;

describe('a direct message', () => {
  it('tells the other person, without its words, and tells nobody else', async () => {
    const id = await conversationOf(consultant, client);
    expect((await post(consultant, id, 'the words stay in the conversation')).statusCode).toBe(201);

    await deliverChatNotices();

    expect(await noticesOf(client, id)).toEqual([{ type_key: 'chat.dm', class: 'activity' }]);
    expect(await noticesOf(consultant, id)).toEqual([]);
    expect(await noticesOf(contractor, id)).toEqual([]);
    const feed = await feedOf(client);
    expect(feed).toContain('You have a new message');
    expect(feed).toContain('Consultant');
    expect(feed).not.toContain('the words stay');
    const stored = await run(`select payload from outbox_event where event_type like 'chat.%'`);
    expect(JSON.stringify(stored.rows)).not.toContain('the words stay');
  });

  it('tells nobody who has muted the conversation', async () => {
    const writer = await signedIn('Muted writer', 'lead_consultant');
    const id = await conversationOf(writer, contractor);
    await run(
      `update chat_member set muted_until = now() + interval '1 day'
        where conversation_id = $1 and user_id = $2`,
      [id, contractor.person.userId],
    );
    await post(writer, id, 'quiet');

    await deliverChatNotices();

    expect(await noticesOf(contractor, id)).toEqual([]);
  });

  it('is no longer shown to somebody who has left the project', async () => {
    const writer = await signedIn('Second writer', 'lead_consultant');
    const leaver = await signedIn('Leaver two', 'main_contractor');
    const id = await conversationOf(writer, leaver);
    await post(writer, id, 'before leaving');
    await deliverChatNotices();
    expect(await feedOf(leaver)).toContain('Second writer');

    await run(`update project_members set deleted_at = now() where user_id = $1`, [
      leaver.person.userId,
    ]);
    await people.secondCompany(leaver.person, PROJECT);

    expect(await feedOf(leaver)).not.toContain('Second writer');
  });
});

describe('what decides whether a notice is shown', () => {
  const describedFor = async (who: Signed, id: string, organisationId?: string) => {
    const { rows } = await run<{ organisation_id: string }>(
      `select organisation_id from participants where id = $1`,
      [who.person.participantId],
    );
    const shown = await describeChats(database, { warn: () => undefined })(
      {
        tenantId: TENANT,
        userId: who.person.userId,
        organisationId: organisationId ?? rows[0]?.organisation_id ?? '',
        locale: 'en',
      },
      [{ type: 'chat_conversation', id, projectId: PROJECT }],
    );
    return shown.get(id);
  };

  /** A conversation with one message, between two new people. */
  const talk = async () => {
    const writer = await signedIn('Writer', 'lead_consultant');
    const reader = await signedIn('Reader', 'main_contractor');
    const id = await conversationOf(writer, reader);
    await post(writer, id, 'hello');
    return { writer, reader, id };
  };

  it('shows it to its reader, with a link to a page that exists', async () => {
    const { reader, id } = await talk();

    expect((await describedFor(reader, id))?.deepLink).toBe(`/projects/${PROJECT}/chat/${id}`);
  });

  it('shows nothing once their role no longer chats', async () => {
    const { reader, id } = await talk();
    await run(
      `update project_member_roles set role_key = 'legal_officer' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [reader.person.userId],
    );

    expect(await describedFor(reader, id)).toBeUndefined();
  });

  it('shows nothing to a request made for another company', async () => {
    const { writer, reader, id } = await talk();
    const { rows } = await run<{ organisation_id: string }>(
      `select organisation_id from participants where id = $1`,
      [writer.person.participantId],
    );

    expect(await describedFor(reader, id, rows[0]?.organisation_id)).toBeUndefined();
  });

  it('is told, and reads it, while their company is suspended', async () => {
    const { reader, id } = await talk();
    await run(`update participants set status = 'suspended' where id = $1`, [
      reader.person.participantId,
    ]);

    expect((await call(reader, 'GET', `/conversations/${id}/messages`)).statusCode).toBe(200);
    expect((await describedFor(reader, id))?.title).toBe('Writer');
    await deliverChatNotices();
    expect(await noticesOf(reader, id)).toHaveLength(1);
  });

  it('tells a person again once their mute has ended', async () => {
    const reader = await signedIn('Reader', 'main_contractor');
    const writer = await signedIn('Later writer', 'lead_consultant');
    const later = await conversationOf(writer, reader);
    await run(
      `update chat_member set muted_until = now() - interval '1 minute'
        where conversation_id = $1 and user_id = $2`,
      [later, reader.person.userId],
    );
    await post(writer, later, 'after the mute');

    await deliverChatNotices();

    expect(await noticesOf(reader, later)).toHaveLength(1);
  });

  it('sends no direct-message notice for a channel', async () => {
    const id = randomUUID();
    const { userId, participantId } = consultant.person;
    await database.withScope(
      { tenantId: TENANT, projectId: PROJECT, userId, participantId },
      async (tx) => {
        await tx.execute(sql`insert into chat_conversation
          (id, tenant_id, project_id, kind, title, created_by, created_by_participant_id)
          values (${id}, ${TENANT}, ${PROJECT}, 'channel', 'Slab', ${userId}, ${participantId})`);
        for (const [who, role] of [
          [consultant, 'admin'],
          [client, 'member'],
        ] as const) {
          await tx.execute(sql`insert into chat_member
            (tenant_id, project_id, conversation_id, user_id, participant_id, added_by, role)
            values (${TENANT}, ${PROJECT}, ${id}, ${who.person.userId},
              ${who.person.participantId}, ${userId}, ${role})`);
        }
      },
    );
    const sent = await post(consultant, id, 'to the channel');
    expect(sent.statusCode).toBe(201);

    // The resolver itself: the describer would also drop the notice further on.
    const [directMessage] = chatNotifications(database);
    const recipients = await database.withTenant(TENANT, (tx) =>
      (directMessage as NonNullable<typeof directMessage>).recipients({
        tx,
        event: {
          envelope: { tenantId: TENANT, projectId: PROJECT },
          payload: {
            conversationId: id,
            messageId: idOf(sent),
            seq: 1,
            senderUserId: userId,
            senderParticipantId: participantId,
            kind: 'channel',
          },
        } as never,
      }),
    );

    expect(recipients).toEqual([]);
    await deliverChatNotices();
    expect((await noticesOf(client, id)).map((notice) => notice.type_key)).toEqual([
      'chat.channel_message',
    ]);
  });
});
