/** The retention purge of ADR-0013 D7, run as `pm_relay` against a real database. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgRetentionStore } from '../../src/platform/events/retention/retention-store.js';
import { type EventsFixture, startEventsFixture, TENANT_A } from './support.js';

let fixture: EventsFixture;
let store: PgRetentionStore;

beforeAll(async () => {
  fixture = await startEventsFixture();
  store = new PgRetentionStore(fixture.relayPool);
});

afterAll(async () => {
  await fixture.stop();
});

beforeEach(async () => {
  await fixture.postgres.adminPool.query('truncate outbox_event, inbox_event');
});

/** A row named by `correlation_id`, published `days` ago, or never when `days` is null. */
async function outboxRow(name: string, days: number | null): Promise<void> {
  await fixture.postgres.adminPool.query(
    `insert into outbox_event (tenant_id, event_type, aggregate_type, aggregate_id, aggregate_version,
        payload, actor_type, occurred_at, correlation_id, created_at, published_at)
     values ($1, 'x.y.v1', 'x', gen_random_uuid(), 1, '{}', 'system', now(), $2,
        now() - interval '100 days', now() - make_interval(days => $3::int))`,
    [TENANT_A, name, days],
  );
}

async function inboxRow(consumer: string, days: number): Promise<void> {
  await fixture.postgres.adminPool.query(
    `insert into inbox_event (consumer, event_id, tenant_id, aggregate_type, aggregate_id,
        aggregate_version, outcome, processed_at)
     values ($1, gen_random_uuid(), $2, 'x', gen_random_uuid(), 1, 'applied',
        now() - make_interval(days => $3::int))`,
    [consumer, TENANT_A, days],
  );
}

const left = async (column: string, table: string): Promise<string[]> =>
  (
    await fixture.postgres.adminPool.query<{ name: string }>(
      `select ${column} as name from ${table} order by 1`,
    )
  ).rows.map((row) => row.name);

const outboxLeft = () => left('correlation_id', 'outbox_event');
const inboxLeft = () => left('consumer', 'inbox_event');

describe('outbox retention', () => {
  it('removes published rows past the retention, never an unpublished one', async () => {
    await outboxRow('old', 15);
    await outboxRow('young', 13);
    await outboxRow('unpublished', null);

    await expect(store.purgeOutbox(14, 100)).resolves.toBe(1);

    await expect(outboxLeft()).resolves.toEqual(['unpublished', 'young']);
  });

  it('keeps a row of 2 days in the database, whatever retention the relay asks for', async () => {
    await outboxRow('two-days', 2);
    await outboxRow('four-days', 4);
    await outboxRow('unpublished', null);

    await expect(store.purgeOutbox(1, 100)).resolves.toBe(1);
    await fixture.relayPool.query('delete from outbox_event');

    await expect(outboxLeft()).resolves.toEqual(['two-days', 'unpublished']);
  });

  it('removes at most the batch, oldest first', async () => {
    await outboxRow('oldest', 30);
    await outboxRow('older', 20);

    await expect(store.purgeOutbox(14, 1)).resolves.toBe(1);

    await expect(outboxLeft()).resolves.toEqual(['older']);
  });
});

describe('inbox retention', () => {
  it('removes rows processed more than 35 days ago, and nothing younger', async () => {
    await inboxRow('old', 36);
    await inboxRow('young', 34);

    await expect(store.purgeInbox(100)).resolves.toBe(1);
    await fixture.relayPool.query('delete from inbox_event');

    await expect(inboxLeft()).resolves.toEqual(['young']);
  });

  it('shows pm_relay no row that is still young', async () => {
    await inboxRow('young', 1);

    await expect(fixture.relayPool.query('select 1 from inbox_event')).resolves.toMatchObject({
      rowCount: 0,
    });
  });
});

describe('the application login', () => {
  it.each(['outbox_event', 'inbox_event'])('cannot delete from %s', async (table) => {
    await expect(
      fixture.database.withTenant(TENANT_A, (tx) => tx.execute(`delete from ${table}`)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
