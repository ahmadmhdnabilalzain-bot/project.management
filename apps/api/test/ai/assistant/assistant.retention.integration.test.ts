/**
 * The purge: what it removes, that it stays inside one tenant, and that the application role
 * cannot reach further through it.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { purgeConversations } from '../../../src/modules/assistant/chat/retention.job.js';
import type { Database } from '../../../src/platform/database/database.js';
import { type MigratedPostgres, startMigratedPostgres } from '../../support/migrated-postgres.js';
import { type Person, seatsOn } from '../../support/seats.js';

const TENANT = randomUUID();
const OTHER_TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();

let fixture: MigratedPostgres;
let database: Database;
let mine: Person;
let theirs: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host'), ($2, 'Other')`, [
    TENANT,
    OTHER_TENANT,
  ]);
  await run(
    `insert into projects (id, tenant_id, name, code)
     values ($1, $2, 'Tower', 'TWR'), ($3, $4, 'Elsewhere', 'ELS')`,
    [PROJECT, TENANT, OTHER_PROJECT, OTHER_TENANT],
  );
  mine = await seatsOn(run, TENANT).seat(PROJECT);
  theirs = await seatsOn(run, OTHER_TENANT).seat(OTHER_PROJECT);
});

afterAll(async () => {
  await fixture.stop();
});

async function conversation(
  tenant: string,
  project: string,
  owner: Person,
  ageDays: number,
): Promise<void> {
  const id = randomUUID();
  await run(
    `insert into assistant_conversations
       (id, tenant_id, project_id, owner_org_id, owner_participant_id, owner_user_id, title,
        last_turn_at)
     values ($1, $2, $3, $4, $5, $7, 'q', now() - make_interval(days => $6))`,
    [id, tenant, project, owner.organisationId, owner.participantId, ageDays, owner.userId],
  );
  await run(
    `insert into assistant_turns
       (id, tenant_id, project_id, owner_org_id, owner_participant_id, owner_user_id,
        conversation_id, seq, request_key, question, status, unavailable_reason)
     values (gen_random_uuid(), $1, $2, $3, $4, $7, $5, 1, $6, 'q', 'unavailable', 'timeout')`,
    [tenant, project, owner.organisationId, owner.participantId, id, randomUUID(), owner.userId],
  );
}

const retention = (days: number) =>
  run(
    `insert into ai_feature_settings (tenant_id, feature, retention_days)
     values ($1, 'assistant', $2)
     on conflict (tenant_id, feature) do update set retention_days = $2`,
    [TENANT, days],
  );

const ages = async (tenant: string): Promise<number[]> => {
  const { rows } = await fixture.adminPool.query<{ age: number }>(
    `select round(extract(epoch from now() - last_turn_at) / 86400)::int as age
       from assistant_conversations where tenant_id = $1 order by age`,
    [tenant],
  );
  return rows.map((row) => row.age);
};

const turnsLeft = async (): Promise<number> =>
  (await fixture.adminPool.query<{ n: number }>(`select count(*)::int as n from assistant_turns`))
    .rows[0]?.n ?? 0;

beforeEach(async () => {
  await run(`delete from assistant_conversations`);
  await run(`delete from ai_feature_settings`);
  await conversation(TENANT, PROJECT, mine, 10);
  await conversation(TENANT, PROJECT, mine, 40);
  await conversation(OTHER_TENANT, OTHER_PROJECT, theirs, 400);
});

describe('the retention purge', () => {
  it('removes what is older than the retention, with its turns, in its own tenant only', async () => {
    await retention(30);

    expect(await purgeConversations(database, TENANT)).toBe(1);

    expect(await ages(TENANT)).toEqual([10]);
    expect(await ages(OTHER_TENANT)).toEqual([400]);
    expect(await turnsLeft()).toBe(2);
  });

  it('applies a lowered retention at the next run and restores nothing when raised', async () => {
    await retention(7);
    expect(await purgeConversations(database, TENANT)).toBe(2);

    await retention(90);
    expect(await purgeConversations(database, TENANT)).toBe(0);
    expect(await ages(TENANT)).toEqual([]);
  });

  it('removes every conversation of the tenant when the retention is zero', async () => {
    await retention(0);

    expect(await purgeConversations(database, TENANT)).toBe(2);

    expect(await ages(OTHER_TENANT)).toEqual([400]);
  });

  it('removes nothing for a tenant that has no setting', async () => {
    expect(await purgeConversations(database, TENANT)).toBe(0);
  });

  it('takes no more than a batch, the oldest first', async () => {
    await retention(1);

    expect(await purgeConversations(database, TENANT, 1)).toBe(1);

    expect(await ages(TENANT)).toEqual([10]);
  });

  it('writes one audit event for a run that removed something', async () => {
    const events = async (): Promise<number> =>
      (
        await fixture.adminPool.query<{ n: number }>(
          `select count(*)::int as n from audit_event
            where action = 'assistant.conversation.purged'`,
        )
      ).rows[0]?.n ?? 0;
    const before = await events();
    await retention(0);

    await purgeConversations(database, TENANT);
    await purgeConversations(database, TENANT);

    expect(await events()).toBe(before + 1);
  });

  it('refuses to run without a tenant', async () => {
    const pool = database.withTenant(TENANT, async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', '', true)`);
      await tx.execute(sql`select public.assistant_purge_expired(10)`);
    });

    await expect(pool).rejects.toMatchObject({ cause: { code: '55000' } });
  });

  it('gives the application no way to another person’s conversation', async () => {
    const seen = await database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
      tx.execute(sql`select id from assistant_conversations`),
    );

    expect(seen.rows).toEqual([]);
  });

  it('shows the purge role the conversations of the transaction’s tenant only', async () => {
    const client = await fixture.adminPool.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.tenant_id', $1, true)`, [OTHER_TENANT]);
      await client.query('set local role pm_assistant_purge');
      const { rows } = await client.query(`select tenant_id from assistant_conversations`);

      expect(rows).toEqual([{ tenant_id: OTHER_TENANT }]);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
