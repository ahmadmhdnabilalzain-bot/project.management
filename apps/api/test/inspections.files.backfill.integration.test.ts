import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAllMigrations } from './support/apply-migrations.js';
import { startPostgres, type PostgresFixture } from './support/infrastructure.js';

/** M07-2b on a database that already holds inspection requests: each attempt gets its file set. */
const DRIZZLE_DIR = fileURLToPath(new URL('../drizzle', import.meta.url));
const SLICE = /(^|_)m07_2b\.sql$|^M07-2b\.sql$/i;
const TENANT = randomUUID();
const PROJECT = randomUUID();
const CONTRACTOR = randomUUID();
const INSPECTOR = randomUUID();
const OTHER = randomUUID();
const SUSPENDED = randomUUID();
const GONE = randomUUID();
const CLIENT = randomUUID();
const DRAFT = randomUUID();
const SENT = randomUUID();
const RETURNED = randomUUID();
const REDRAFT = randomUUID();

let postgres: PostgresFixture;
let scratch: string;
let admin: pg.Pool;
let owner: pg.Pool;

/** The slice's statements, as a draft or under the number it got at the merge. */
function sliceStatements(): string[] {
  const found = [join(DRIZZLE_DIR, 'drafts'), DRIZZLE_DIR].flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => SLICE.test(name))
      .map((name) => join(dir, name)),
  );
  const [file] = found;
  if (file === undefined) throw new Error('M07-2b has no migration file.');
  return readFileSync(file, 'utf8')
    .split('--> statement-breakpoint')
    .filter((statement) => statement.trim() !== '');
}

/** Every numbered migration before this slice, and no draft. */
function withoutSlice(): string {
  const drizzleDir = join(scratch, 'drizzle');
  cpSync(DRIZZLE_DIR, drizzleDir, { recursive: true });
  rmSync(join(drizzleDir, 'drafts'), { recursive: true, force: true });
  const journalPath = join(drizzleDir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  const slice = journal.entries.find((entry) => SLICE.test(`${entry.tag}.sql`));
  journal.entries = journal.entries.filter((entry) => !slice || entry.idx < slice.idx);
  writeFileSync(journalPath, JSON.stringify(journal));
  return drizzleDir;
}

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
    for (const org of [CONTRACTOR, INSPECTOR, OTHER, SUSPENDED, GONE, CLIENT]) {
      await client.query(
        `insert into organisations (id, tenant_id, legal_name_en, party_types)
         values ($1, $2, $3, '{lead_consultant}')`,
        [org, TENANT, org.slice(0, 8)],
      );
    }
    for (const [org, partyType, status, deleted] of [
      [CONTRACTOR, 'main_contractor', 'active', false],
      [INSPECTOR, 'supervision_consultant', 'active', false],
      [OTHER, 'lead_consultant', 'active', false],
      [SUSPENDED, 'lead_consultant', 'suspended', false],
      [GONE, 'lead_consultant', 'active', true],
      [CLIENT, 'developer', 'active', false],
    ] as const) {
      await client.query(
        `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
           access_mode, deleted_at, short_code)
         values (gen_random_uuid(), $1, $2, $3, $4, $5, 'user', $6, $7)`,
        [
          TENANT,
          PROJECT,
          org,
          partyType,
          status,
          deleted ? new Date() : null,
          org.slice(0, 6).toUpperCase(),
        ],
      );
    }
    const attempt = async (id: string, status: string, sent: readonly boolean[]) => {
      const requestId = randomUUID();
      await client.query(
        `insert into inspection_requests (id, tenant_id, project_id, ref, owner_org_id,
           counterpart_org_id, discipline_code, wbs_node_id, location_node_id, no_itp_reason,
           status, current_attempt_no, created_by, updated_by)
         values ($1, $2, $3, $4, $5, $6, 'CIVIL', gen_random_uuid(), gen_random_uuid(), 'r', $7, $8,
           gen_random_uuid(), gen_random_uuid())`,
        [
          requestId,
          TENANT,
          PROJECT,
          `WIR-${requestId.slice(0, 8)}`,
          CONTRACTOR,
          sent[0] ? INSPECTOR : null,
          status,
          sent.length,
        ],
      );
      for (const [index, wasSent] of sent.entries()) {
        await client.query(
          `insert into inspection_attempts (id, tenant_id, project_id, request_id, attempt_no, lang,
             submitted_by, submitted_at)
           values ($1, $2, $3, $4, $5, 'en', $6, $7)`,
          [
            index === 0 ? id : REDRAFT,
            TENANT,
            PROJECT,
            requestId,
            index + 1,
            wasSent ? randomUUID() : null,
            wasSent ? new Date() : null,
          ],
        );
      }
    };
    await attempt(DRAFT, 'draft', [false]);
    await attempt(SENT, 'submitted', [true]);
    await attempt(RETURNED, 'draft', [true, false]);
  } finally {
    await client.query('set session_replication_role = origin');
    client.release();
  }
}

beforeAll(async () => {
  postgres = await startPostgres();
  scratch = mkdtempSync(join(tmpdir(), 'inspection-files-backfill-'));
  await postgres.adminPool.query('create database files_backfill owner pm_migrator');
  const urlOf = (base: string): string => {
    const url = new URL(base);
    url.pathname = '/files_backfill';
    return url.toString();
  };
  owner = new pg.Pool({ connectionString: urlOf(postgres.urlFor('pm_migrator')), max: 2 });
  admin = new pg.Pool({
    connectionString: urlOf(postgres.adminPool.options.connectionString ?? ''),
    max: 2,
  });
  await applyAllMigrations(owner, { drizzleDir: withoutSlice() });
  await seed();
  // One transaction, as the migrator runs it: the originator check fires at the commit.
  const client = await owner.connect();
  try {
    await client.query('begin');
    for (const statement of sliceStatements()) await client.query(statement);
    await client.query('commit');
  } finally {
    client.release();
  }
});

afterAll(async () => {
  await owner.end();
  await admin.end();
  rmSync(scratch, { recursive: true, force: true });
  await postgres.stop();
});

describe('M07-2b on filled tables', () => {
  const grantsOf = async (attemptId: string) => {
    const { rows } = await admin.query<{ org_id: string; grant_role: string }>(
      `select org_id, grant_role from record_party_grant
       where record_type = 'wir' and record_id = $1`,
      [attemptId],
    );
    return Object.fromEntries(rows.map((row) => [row.org_id, row.grant_role]));
  };
  const unsent = { [CONTRACTOR]: 'originator' };
  const sent = { [CONTRACTOR]: 'originator', [INSPECTOR]: 'reviewer', [OTHER]: 'copy' };

  it('gives every attempt a file set', async () => {
    const { rows } = await admin.query<{ id: string }>('select id from inspection_attempt_files');
    expect(rows.map((row) => row.id).sort()).toEqual([DRAFT, SENT, RETURNED, REDRAFT].sort());
  });

  it('leaves a set that was never sent with its writer alone', async () => {
    expect(await grantsOf(DRAFT)).toEqual(unsent);
    expect(await grantsOf(REDRAFT)).toEqual(unsent);
  });

  it('shares a sent set as the send would have', async () => {
    expect(await grantsOf(SENT)).toEqual(sent);
    expect(await grantsOf(RETURNED)).toEqual(sent);
  });

  it('leaves forced row security on', async () => {
    const { rows } = await admin.query<{ relname: string }>(
      `select relname from pg_class where relrowsecurity and not relforcerowsecurity
         and relname in ('participants', 'inspection_requests', 'inspection_attempts',
                         'inspection_attempt_files', 'record_party_grant')`,
    );
    expect(rows).toEqual([]);
  });
});
