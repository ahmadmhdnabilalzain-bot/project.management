import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startPostgres, type PostgresFixture } from '../support/infrastructure.js';
import { databaseUpTo, type PartlyMigrated } from '../support/migrate-up-to.js';

// The removed-parties migration also revokes what parties removed before it still hold.

const LAST_NUMBERED = 34;
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TENANT = ID(1);
const PROJECT = ID(2);
const LIVE = ID(3);
const GONE = ID(4);
const NOTE = ID(5);

let postgres: PostgresFixture;
const opened: PartlyMigrated[] = [];

beforeAll(async () => {
  postgres = await startPostgres();
});

afterAll(async () => {
  await Promise.all(opened.map((database) => database.close()));
  await postgres.stop();
});

/** An older database: one live and one removed party, holding grants on one note. */
async function older(
  name: string,
  grants: readonly (readonly [string, string])[],
  left = "status = 'removed'",
) {
  const scratch = mkdtempSync(join(tmpdir(), 'grtx-'));
  const database = await databaseUpTo(postgres, scratch, name, LAST_NUMBERED);
  opened.push(database);
  const { admin } = database;
  await admin.query(`insert into tenants (id, name) values ($1, 'T')`, [TENANT]);
  await admin.query(`insert into projects (id, tenant_id, code, name) values ($1, $2, 'P1', 'P')`, [
    PROJECT,
    TENANT,
  ]);
  for (const org of [LIVE, GONE]) {
    await admin.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'O', '{main_contractor}')`,
      [org, TENANT],
    );
    await admin
      .query(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status) values ($1, $2, $3, 'main_contractor', 'active')`,
        [TENANT, PROJECT, org],
      )
      .catch(async () => {
        await admin.query(
          `insert into participants (tenant_id, project_id, organisation_id, party_type, status) values ($1, $2, $3, 'supervision_consultant', 'active')`,
          [TENANT, PROJECT, org],
        );
      });
  }
  await admin.query(`update participants set ${left} where organisation_id = $1`, [GONE]);
  for (const [org, role] of grants) {
    await admin.query(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       values ($1, $2, 'note', $3, $4, $5, $4)`,
      [TENANT, PROJECT, NOTE, org, role],
    );
  }
  return database;
}

const holders = async (database: PartlyMigrated): Promise<string[]> =>
  (
    await database.admin.query<{ org_id: string }>(
      `select org_id from record_party_grant order by org_id`,
    )
  ).rows.map((row) => row.org_id);

describe('upgrading a database with removed parties', () => {
  it('revokes their grants and keeps the live ones', async () => {
    const database = await older('grtx_revokes', [
      [LIVE, 'originator'],
      [GONE, 'reviewer'],
    ]);
    await database.finish();
    await expect(holders(database)).resolves.toEqual([LIVE]);
  });

  it.each([
    ['soft-deleted', 'grtx_deleted', 'deleted_at = now()', [LIVE]],
    ['only invited, never removed', 'grtx_invited', "status = 'invited'", [LIVE, GONE]],
  ])('treats a party that is %s', async (_name, db, left, kept) => {
    const database = await older(
      db,
      [
        [LIVE, 'originator'],
        [GONE, 'reviewer'],
      ],
      left,
    );
    await database.finish();
    await expect(holders(database)).resolves.toEqual(kept);
  });

  // An invitation is live but keeps nothing, so the earlier deletion still counts.
  it('revokes from a party that was soft-deleted and is only invited again', async () => {
    const database = await older(
      'grtx_reinvited',
      [
        [LIVE, 'originator'],
        [GONE, 'reviewer'],
      ],
      'deleted_at = now()',
    );
    await database.admin.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, 'supervision_consultant', 'invited')`,
      [TENANT, PROJECT, GONE],
    );
    await database.finish();
    await expect(holders(database)).resolves.toEqual([LIVE]);
  });

  it('aborts, changing nothing, when a removed party is the only originator', async () => {
    const database = await older('grtx_aborts', [[GONE, 'originator']]);
    await expect(database.finish()).rejects.toHaveProperty(
      'cause.message',
      expect.stringContaining('only originator of a record'),
    );
    await expect(holders(database)).resolves.toEqual([GONE]);
  });
});
