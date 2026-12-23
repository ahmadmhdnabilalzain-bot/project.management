/**
 * The first submits of a tenant that has no review chain yet. Two at once publish one chain.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  draft,
  fixture,
  send,
  startSubmitFixtureWithoutChain,
} from './submittal-submit.fixture.js';

beforeAll(startSubmitFixtureWithoutChain);

afterAll(async () => {
  await fixture.stop();
});

const waitingForChain = async () => {
  const { rows } = await fixture.postgres.adminPool.query<{ count: number }>(
    `select count(*)::int as count from pg_stat_activity
      where datname = current_database() and wait_event = 'advisory'`,
  );
  return rows[0]?.count ?? 0;
};

describe('two first submits of a tenant without a chain', () => {
  it('publish one version between them, and both go to review', async () => {
    const drafts = [await draft(), await draft()];
    const release = Promise.withResolvers<boolean>();
    const held = Promise.withResolvers<boolean>();
    // Holds the chain's lock until both submits have found no chain and are queued for it.
    const holder = fixture.asParty(IDS.contractor, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('workflow.template:02.submittal_review', 0))`,
      );
      held.resolve(true);
      await release.promise;
    });
    await held.promise;
    const sent = Promise.all(drafts.map(({ submittalId }) => send(submittalId)));
    try {
      await vi.waitFor(
        async () => {
          expect(await waitingForChain()).toBe(2);
        },
        { timeout: 5000 },
      );
    } finally {
      release.resolve(true);
      await holder;
    }

    await expect(sent).resolves.toHaveLength(2);
    const versions = await fixture.postgres.adminPool.query(
      `select 1 from workflow_template_version where template_key = '02.submittal_review'`,
    );
    expect(versions.rows).toHaveLength(1);
  });
});
