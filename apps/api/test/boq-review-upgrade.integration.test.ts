/**
 * P-BOQ2 on a database that already holds a draft: the draft becomes private to the company that
 * owns its bill. The migrator is held by row security, so the fill has to lift it and put it back.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readDrafts } from '../src/platform/database/migrations/drafts.js';
import { startPostgres, type PostgresFixture } from './support/infrastructure.js';
import { databaseUpTo, type PartlyMigrated } from './support/migrate-up-to.js';

const DRAFTS = fileURLToPath(new URL('../drizzle/drafts', import.meta.url));
/** The last numbered migration before the drafts of the bill of quantities. */
const BEFORE = 119;

let postgres: PostgresFixture;
let old: PartlyMigrated;
let scratch: string;

beforeAll(async () => {
  postgres = await startPostgres();
  scratch = mkdtempSync(join(tmpdir(), 'boq-upgrade-'));
  old = await databaseUpTo(postgres, scratch, 'boq_upgrade', BEFORE);
}, 240_000);

afterAll(async () => {
  await old.close();
  await postgres.stop();
  rmSync(scratch, { recursive: true, force: true });
});

/** One draft file, applied as the schema owner in one transaction, as the harness does. */
async function apply(slice: string): Promise<void> {
  const draft = readDrafts(DRAFTS).find((one) => one.sliceId === slice);
  if (draft === undefined) throw new Error(`No draft ${slice}.`);
  const client = await old.owner.connect();
  try {
    await client.query('begin');
    for (const statement of draft.statements) {
      if (statement.trim() !== '') await client.query(statement);
    }
    await client.query('commit');
  } finally {
    client.release();
  }
}

/** A draft bill as P-BOQ1 holds it; the keys around it are not what this test is about. */
async function draftRow(): Promise<{ owner: string; revision: string }> {
  const [tenant, project, bill, owner, user, revision] = Array.from({ length: 6 }, () =>
    randomUUID(),
  );
  const client = await old.admin.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(
      `insert into boq_bill (id, tenant_id, project_id, owner_org_id, title, created_by)
       values ($1, $2, $3, $4, 'Old draft', $5)`,
      [bill, tenant, project, owner, user],
    );
    await client.query(
      `insert into boq_revision (id, tenant_id, project_id, bill_id, revision_no)
       values ($1, $2, $3, $4, 1)`,
      [revision, tenant, project, bill],
    );
  } finally {
    await client.query(`set session_replication_role = default`);
    client.release();
  }
  return { owner: owner ?? '', revision: revision ?? '' };
}

describe('P-BOQ2 on a database with a draft', () => {
  it('fills the private company of the draft and forces row security again', async () => {
    await apply('P-BOQ1');
    const row = await draftRow();

    await apply('P-BOQ2');

    const { rows } = await old.admin.query(
      'select private_to_org_id from boq_revision where id = $1',
      [row.revision],
    );
    expect(rows).toEqual([{ private_to_org_id: row.owner }]);
    const forced = await old.admin.query(
      `select relname from pg_class
        where relname in ('boq_bill', 'boq_revision') and relforcerowsecurity
        order by relname`,
    );
    expect(forced.rows).toEqual([{ relname: 'boq_bill' }, { relname: 'boq_revision' }]);
  });
});
