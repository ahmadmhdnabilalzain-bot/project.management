/**
 * What the database itself shows of a round's sealed work, whatever a query forgets: the read rule
 * `sealed_released` of the four tables, with two reviews side by side (design 02 §2.4.6). The rows
 * are put there past the triggers, so that only the read rule is under test.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import { answers, seedActivity, sentBackWith, withBoth } from './submittal-hse.fixture.js';
import {
  commanded,
  fixture,
  join,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

const TABLES = [
  'markup_layers',
  'markup_annotations',
  'review_comments',
  'submittal_point_verdicts',
] as const;
type Table = (typeof TABLES)[number];

beforeAll(async () => {
  await startStory();
  await join('hse');
  await seedActivity();
});
afterAll(stopStory);

/** What each row needs beside the columns all four share. */
const OWN_COLUMNS: Readonly<Record<Table, Record<string, string>>> = {
  markup_layers: {
    author_user_id: 'author',
    attachment_id: 'gen_random_uuid()',
    canonical_sha256: `repeat('a', 64)`,
    colour_token: `'markup-1'`,
  },
  markup_annotations: {
    layer_id: 'gen_random_uuid()',
    sort_order: '1',
    page_no: '1',
    kind: `'rectangle'`,
    geometry: `'{}'::jsonb`,
  },
  review_comments: {
    author_user_id: 'author',
    body: `'No rescue plan.'`,
    lang: `'en'`,
    requires_action: 'false',
    created_at: 'now()',
  },
  submittal_point_verdicts: {
    author_user_id: 'author',
    comment_id: 'gen_random_uuid()',
    verdict: `'close'`,
  },
};

/** One sealed row of the HSE adviser's step in each table. */
async function sealedRows(id: string): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    for (const table of TABLES) {
      const own = Object.entries(OWN_COLUMNS[table]);
      const values = own.map(([, value]) => (value === 'author' ? `'${userOf('hse')}'` : value));
      await client.query(
        `insert into ${table}
           (tenant_id, project_id, submittal_revision_id, workflow_step_id, author_org_id,
            ${own.map(([column]) => column).join(', ')})
         select s.tenant_id, s.project_id, s.submittal_revision_id, s.workflow_step_id,
           s.organisation_id, ${values.join(', ')}
           from submittal_review_steps s
           join submittal_revisions r on r.id = s.submittal_revision_id
          where r.submittal_id = $1 and s.step_key = 'hseReview'`,
        [id],
      );
    }
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
}

const seenBy = (org: string, table: Table, id: string) =>
  fixture.asParty(org, async (tx) => {
    const found = await tx.execute(
      sql`select 1 from ${sql.identifier(table)} t
            join submittal_revisions r on r.id = t.submittal_revision_id
           where r.submittal_id = ${id}`,
    );
    return found.rows.length;
  });

describe.each(TABLES)('%s of a round with two reviews', (table) => {
  it('is the reviewer’s alone while the round is open', async () => {
    const id = await withBoth();
    await sealedRows(id);

    expect(await seenBy(IDS.consultant, table, id)).toBe(1);
    expect(await seenBy(IDS.contractor, table, id)).toBe(0);
  });

  it('stays theirs when the round is withdrawn before the other review answered', async () => {
    const id = await withBoth();
    await answers('hse', id, sentBackWith('No fall protection.'));
    await sealedRows(id);

    await commanded('manager', id, 'withdraw');

    expect(await seenBy(IDS.consultant, table, id)).toBeGreaterThan(0);
    expect(await seenBy(IDS.contractor, table, id)).toBe(0);
  });

  it('is released to the contractor when both have answered', async () => {
    const id = await withBoth();
    await answers('resident', id, { outcome: 'approved' });
    await answers('hse', id, { outcome: 'approved' });
    await sealedRows(id);

    expect(await seenBy(IDS.contractor, table, id)).toBeGreaterThan(0);
  });
});
