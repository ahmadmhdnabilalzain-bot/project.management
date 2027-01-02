import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type BackfillDatabase, startBackfillDatabase } from './support/backfill.js';

/**
 * M07-3b on a database that already holds inspections of both kinds: each material attempt gets
 * its file set and grants under `mir`, and a work attempt gets none.
 */
const TENANT = randomUUID();
const PROJECT = randomUUID();
const CONTRACTOR = randomUUID();
const INSPECTOR = randomUUID();
const OTHER = randomUUID();
const DRAFT = randomUUID();
const SENT = randomUUID();
const WORK = randomUUID();

let database: BackfillDatabase;
let admin: pg.Pool;

async function seed(): Promise<void> {
  const client = await admin.connect();
  try {
    // Only the rows the backfill reads matter here, so their parents are left out.
    await client.query('set session_replication_role = replica');
    // The parents the migration's own foreign keys look up.
    await client.query(`insert into tenants (id, name) values ($1, 'T')`, [TENANT]);
    await client.query(`insert into projects (id, tenant_id, name) values ($1, $2, 'P')`, [
      PROJECT,
      TENANT,
    ]);
    for (const [org, partyType] of [
      [CONTRACTOR, 'main_contractor'],
      [INSPECTOR, 'supervision_consultant'],
      [OTHER, 'lead_consultant'],
    ] as const) {
      await client.query(
        `insert into organisations (id, tenant_id, legal_name_en, party_types)
         values ($1, $2, $3, $4)`,
        [org, TENANT, org.slice(0, 8), [partyType]],
      );
      await client.query(
        `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
           access_mode, short_code)
         values (gen_random_uuid(), $1, $2, $3, $4, 'active', 'user', $5)`,
        [TENANT, PROJECT, org, partyType, org.slice(0, 6).toUpperCase()],
      );
    }
    for (const [attemptId, kind, sent] of [
      [DRAFT, 'material', false],
      [SENT, 'material', true],
      [WORK, 'work', true],
    ] as const) {
      const requestId = randomUUID();
      await client.query(
        `insert into inspection_requests (id, tenant_id, project_id, ref, kind, owner_org_id,
           counterpart_org_id, discipline_code, wbs_node_id, location_node_id, no_itp_reason,
           status, current_attempt_no, created_by, updated_by)
         values ($1, $2, $3, $4, $5, $6, $7, 'CIVIL', gen_random_uuid(), gen_random_uuid(), 'r',
           $8, 1, gen_random_uuid(), gen_random_uuid())`,
        [
          requestId,
          TENANT,
          PROJECT,
          requestId.slice(0, 8),
          kind,
          CONTRACTOR,
          sent ? INSPECTOR : null,
          sent ? 'submitted' : 'draft',
        ],
      );
      await client.query(
        `insert into inspection_attempts (id, tenant_id, project_id, request_id, attempt_no, lang,
           submitted_by, submitted_at)
         values ($1, $2, $3, $4, 1, 'en', $5, $6)`,
        [
          attemptId,
          TENANT,
          PROJECT,
          requestId,
          sent ? randomUUID() : null,
          sent ? new Date() : null,
        ],
      );
    }
  } finally {
    await client.query('set session_replication_role = origin');
    client.release();
  }
}

beforeAll(async () => {
  database = await startBackfillDatabase('M07-3b', ['M07-2b', 'M07-3a']);
  ({ admin } = database);
  await seed();
  await database.migrate();
});

afterAll(async () => {
  await database.stop();
});

describe('M07-3b on filled tables', () => {
  const grantsOf = async (attemptId: string) => {
    const { rows } = await admin.query<{ org_id: string; grant_role: string }>(
      `select org_id, grant_role from record_party_grant
       where record_type = 'mir' and record_id = $1`,
      [attemptId],
    );
    return Object.fromEntries(rows.map((row) => [row.org_id, row.grant_role]));
  };

  it('gives every material attempt a file set, and no work attempt one', async () => {
    const { rows } = await admin.query<{ id: string }>(
      'select id from inspection_material_attempt_files',
    );
    expect(rows.map((row) => row.id).sort()).toEqual([DRAFT, SENT].sort());
    expect(await grantsOf(WORK)).toEqual({});
  });

  it('leaves a set that was never sent with its writer, and shares a sent one', async () => {
    expect(await grantsOf(DRAFT)).toEqual({ [CONTRACTOR]: 'originator' });
    expect(await grantsOf(SENT)).toEqual({
      [CONTRACTOR]: 'originator',
      [INSPECTOR]: 'reviewer',
      [OTHER]: 'copy',
    });
  });

  it('leaves forced row security on', async () => {
    const { rows } = await admin.query<{ relname: string }>(
      `select relname from pg_class where relrowsecurity and not relforcerowsecurity
         and relname in ('participants', 'inspection_requests', 'inspection_attempts',
                         'inspection_material_attempt_files', 'record_party_grant')`,
    );
    expect(rows).toEqual([]);
  });
});
