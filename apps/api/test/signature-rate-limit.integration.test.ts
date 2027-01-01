/**
 * The signing limit reads the audit log, the largest table an installation has: it must go by the
 * index on time, and by the clock that wrote the times.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  recentChallenges,
  recentChallengesQuery,
} from '../src/modules/signatures/signature-challenge.repository.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { createHarness, type Harness, IDS, seedWorld } from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  // A log with a long past, written directly: its hashes are not what is tested.
  await postgres.adminPool.query(
    `insert into audit_event (id, tenant_id, seq, prev_hash, hash, occurred_at, actor_type,
       actor_id, action)
     select gen_random_uuid(), $1, 1000000 + n, repeat('a', 64), repeat('b', 64),
       now() - make_interval(secs => 120 + n), 'user', gen_random_uuid(), 'seed.event'
       from generate_series(1, 20000) n`,
    [IDS.tenantA],
  );
  await postgres.adminPool.query('analyze audit_event');
});

afterAll(async () => {
  await postgres.stop();
});

/** Ten challenges of one person, written by an application whose clock is off by `skewMs`. */
async function tenChallenges(userId: string, clock: () => Date): Promise<void> {
  const writer = new AuditWriter(clock);
  for (let i = 0; i < 10; i += 1) {
    await harness.database.withTenant(IDS.tenantA, (tx) =>
      writer.record(tx, {
        actorType: 'user',
        actorId: userId,
        action: 'signature.challenge_created',
        recordType: 'submittal',
        recordId: randomUUID(),
      }),
    );
  }
}

const counted = (userId: string, clock: () => Date) =>
  harness.database.withTenant(IDS.tenantA, (tx) => recentChallenges(tx, userId, clock));

describe('the count of recent challenges', () => {
  it('reads the last minute by the index on time, not the whole log', async () => {
    const plan = await harness.database.withTenant(IDS.tenantA, async (tx) => {
      const { rows } = await tx.execute<{ 'QUERY PLAN': string }>(
        sql`explain ${recentChallengesQuery(randomUUID(), new Date())}`,
      );
      return rows.map((row) => row['QUERY PLAN']).join('\n');
    });

    expect(plan).toContain('audit_event_tenant_occurred_idx');
    expect(plan).toMatch(/Index Cond:.*occurred_at >/);
  });

  it.each([
    ['behind', -90_000],
    ['ahead', 90_000],
  ])('holds when the application clock is %s the database one', async (_name, skewMs) => {
    const userId = randomUUID();
    const clock = () => new Date(Date.now() + skewMs);
    await tenChallenges(userId, clock);

    const recent = await counted(userId, clock);

    expect(recent.made).toBe(10);
    expect(recent.oldestLeavesInSeconds).toBeGreaterThanOrEqual(1);
    expect(recent.oldestLeavesInSeconds).toBeLessThanOrEqual(60);
  });

  it('never asks for more than a minute, whatever another instance wrote', async () => {
    const userId = randomUUID();
    await tenChallenges(userId, () => new Date(Date.now() + 300_000));

    const recent = await counted(userId, () => new Date());

    expect(recent.oldestLeavesInSeconds).toBe(60);
  });
});
