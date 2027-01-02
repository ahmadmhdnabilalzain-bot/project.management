/** What people write stays out of every log line, whether the message goes through or not. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  client,
  consultant,
  contractor,
  conversationOf,
  database,
  post,
  PROJECT,
  run,
  startChatSession,
  stopChatSession,
  TENANT,
} from './support/chat-session.js';

const lines: string[] = [];
beforeAll(() => startChatSession({ write: (line) => void lines.push(line) }));
afterAll(stopChatSession);

/** No hex id, time or address can spell it. */
const words = () => `zyzzyva-${lines.length}-marmalade`;

const expectUnlogged = (text: string) => {
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.filter((line) => line.includes(text))).toEqual([]);
};

describe('the text of a message', () => {
  it('is in no log line when it is sent, nor in the audit trail or a kept answer', async () => {
    const id = await conversationOf(consultant, client);
    const text = words();

    expect((await post(consultant, id, text)).statusCode).toBe(201);

    expectUnlogged(text);
    const kept = await run(
      `select 1 from audit_event where row_to_json(audit_event)::text like '%' || $1 || '%'
       union all
       select 1 from idempotency_key
        where concat(response_headers, response_body) like '%' || $1 || '%'`,
      [text],
    );
    expect(kept.rows).toEqual([]);
  });

  it('is in no log line when it is refused', async () => {
    const id = await conversationOf(consultant, client);
    const text = words();

    const notMember = await post(contractor, id, text);
    const tooLong = await post(consultant, id, `${text} ${'a'.repeat(4001)}`);
    const unknownField = await call(consultant, 'POST', `/conversations/${id}/messages`, {
      body: text,
      clientMsgId: randomUUID(),
      extra: text,
    });

    expect([notMember.statusCode, tooLong.statusCode, unknownField.statusCode]).toEqual([
      404, 400, 400,
    ]);
    expectUnlogged(text);
  });

  it('is in no log line when the database fails while it is written', async () => {
    const id = await conversationOf(consultant, client);
    const text = words();
    await run(`create function chat_test_break() returns trigger language plpgsql as
      $$ begin raise exception 'broken on purpose'; end $$`);
    await run(`create trigger chat_test_break before insert on chat_message_revision
      for each row execute function chat_test_break()`);

    const failed = await post(consultant, id, text);
    await run(`drop trigger chat_test_break on chat_message_revision`);

    expect(failed.statusCode, failed.body).toBe(500);
    expect(failed.body).not.toContain(text);
    // The failure itself is logged, with the values of the query taken out.
    expect(lines.some((line) => line.includes('params: [redacted]'))).toBe(true);
    expectUnlogged(text);
  });
});

describe('a contractor held silent in a channel the consultant left', () => {
  it('is told the conversation is read only', async () => {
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
          [client, 'admin'],
          [contractor, 'member'],
        ] as const) {
          await tx.execute(sql`insert into chat_member
            (tenant_id, project_id, conversation_id, user_id, participant_id, added_by, role)
            values (${TENANT}, ${PROJECT}, ${id}, ${who.person.userId},
              ${who.person.participantId}, ${userId}, ${role})`);
        }
        await tx.execute(sql`update chat_member set left_at = now()
          where conversation_id = ${id} and user_id = ${userId}`);
      },
    );

    const refused = await post(contractor, id, 'alone with them');

    expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([
      422,
      'CONVERSATION_READ_ONLY',
    ]);
  });
});
