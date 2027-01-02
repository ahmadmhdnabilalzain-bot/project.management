/**
 * What the export cleanup costs: which companies it visits, where a run begins, and whether the
 * queries of the cleanup and of the limits use an index on a table that has grown.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import type { RequestScope } from '../../src/platform/database/scope-transaction.js';
import {
  fixture,
  run,
  startStoryWith,
  stopStory,
  userOf,
} from '../document-control/submittal-story.fixture.js';
import { IDS } from '../grants/grants-fixture.js';
import { exportWorker } from '../support/export-worker.js';

const worker = exportWorker((text, values) => fixture.postgres.adminPool.query(text, values));
/** One run of the job every fifteen minutes. */
const RUN_MS = 900_000;

beforeAll(async () => {
  await startStoryWith(() => undefined);
}, 240_000);
afterAll(stopStory);

/** The (project, company) pairs one run binds, in the order it takes them. */
async function visited(now: Date): Promise<string[]> {
  const seen: string[] = [];
  const recording = {
    withTenant: fixture.database.withTenant.bind(fixture.database),
    withScope: (scope: RequestScope, work: Parameters<Database['withScope']>[1]) => {
      if (scope.partyOrgId !== undefined) {
        seen.push(`${scope.projectId} ${scope.partyOrgId ?? ''}`);
      }
      return fixture.database.withScope(scope, work);
    },
  } as unknown as Database;
  await worker.cleanUp(recording, IDS.tenantA, now);
  return [...new Set(seen)];
}

describe('whom the cleanup visits', () => {
  it('visits each company of each project, and no company of another project', async () => {
    const { rows } = await run(
      `select distinct project_id || ' ' || organisation_id as pair from participants
        where tenant_id = $1`,
      [IDS.tenantA],
    );

    const pairs = await visited(new Date());

    expect(pairs.sort()).toEqual((rows as { pair: string }[]).map(({ pair }) => pair).sort());
    expect(new Set(pairs.map((pair) => pair.split(' ')[0])).size).toBeGreaterThan(1);
  });

  it('begins one project further on in the next run, so none is always last', async () => {
    const now = new Date();
    const first = (await visited(now))[0]?.split(' ')[0];
    const next = (await visited(new Date(now.getTime() + RUN_MS)))[0]?.split(' ')[0];

    expect(next).not.toBe(first);
  });
});

describe('the queries on a table of 100,000 exports', () => {
  beforeAll(async () => {
    const client = await fixture.postgres.adminPool.connect();
    try {
      // The people who asked are invented: the foreign key to them is not what is measured.
      await client.query(`set session_replication_role = replica`);
      await client.query(
        `insert into document_export_jobs (id, status, tenant_id, project_id, owner_org_id,
           requested_by, dataset, format, locale, filters, object_key, created_at, expires_at)
         select gen_random_uuid(), case when n % 5000 = 0 then 'queued' else 'succeeded' end,
           $1, $2, $3, gen_random_uuid(), 'rfis', 'xlsx', 'en', '{}',
           case when n % 100 = 0 then 'k' || n end,
           now() - (n * interval '1 minute'), now() - (n * interval '1 minute') + interval '7 days'
         from generate_series(1, 100000) n`,
        [IDS.tenantA, IDS.projectA1, IDS.contractor],
      );
      await client.query(`analyze document_export_jobs`);
    } finally {
      await client.query(`reset session_replication_role`);
      client.release();
    }
  }, 240_000);

  const plan = async (query: ReturnType<typeof sql>): Promise<string> => {
    const scope = { tenantId: IDS.tenantA, projectId: IDS.projectA1, partyOrgId: IDS.contractor };
    const { rows } = await fixture.database.withScope(scope, (tx) =>
      tx.execute<{ 'QUERY PLAN': string }>(sql`explain (analyze, costs off) ${query}`),
    );
    return rows.map((row) => row['QUERY PLAN']).join('\n');
  };

  it.each([
    [
      'a person’s requests of the last hour',
      'asked',
      () => sql`select count(*) from document_export_jobs
        where requested_by = ${userOf('engineer')} and created_at > now() - interval '1 hour'`,
    ],
    [
      'the company’s waiting jobs',
      'waiting',
      () => sql`select count(*) from document_export_jobs
        where status in ('queued', 'running') and created_at > now() - interval '1 hour'`,
    ],
    [
      'the jobs never finished',
      'waiting',
      () => sql`select id from document_export_jobs
        where (status = 'queued' or (status = 'running' and lease_until <= now()))
          and created_at <= now() - interval '1 hour' limit 200`,
    ],
    [
      'the expired files',
      'file',
      () => sql`select id, object_key from document_export_jobs
        where object_key is not null and expires_at <= now() limit 200`,
    ],
  ])('finds %s by an index', async (_, index, query) => {
    const text = await plan(query());

    expect(text).toContain(`document_export_jobs_${index}_idx`);
    expect(text).not.toContain('Seq Scan');
  });
});
