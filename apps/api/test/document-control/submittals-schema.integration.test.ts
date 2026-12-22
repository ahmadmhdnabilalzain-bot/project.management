import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type GrantsFixture, IDS, newId, startGrantsFixture } from '../grants/grants-fixture.js';

// The tables of M02-4a against the real database: who reads a submittal and each of its revisions,
// and what the database refuses whatever the service does.

const HANDLER = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1';
const IDENTITY = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2';

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  const admin = fixture.postgres.adminPool;
  await admin.query(
    `insert into identity (identity_id, issuer, subject) values ($1, 'test', 'handler')`,
    [IDENTITY],
  );
  await admin.query(
    `insert into users (id, tenant_id, identity_id, display_name)
     values ($1, $2, $3, 'Handler')`,
    [HANDLER, IDS.tenantA, IDENTITY],
  );
});

afterAll(async () => {
  await fixture.stop();
});

const grant = (org: string, type: string, id: string, grantee: string, role: string) =>
  fixture.asParty(org, (tx) =>
    tx.execute(
      sql`select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${grantee}::uuid, ${role}::text)`,
    ),
  );

/** A submittal of the contractor with its first revision, both granted to the contractor alone. */
async function createSubmittal(): Promise<{ submittal: string; revision: string }> {
  const submittal = newId();
  const revision = newId();
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`
      insert into submittals (id, tenant_id, project_id, owner_org_id, kind, handler_user_id)
      values (${submittal}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, 'mas', ${HANDLER})`);
    await tx.execute(
      sql`select pm_grants.grant_record_access('submittal', ${submittal}::uuid, ${IDS.contractor}::uuid, 'originator')`,
    );
    await tx.execute(sql`
      insert into submittal_revisions (id, tenant_id, project_id, owner_org_id, submittal_id, revision_no, title_en)
      values (${revision}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, ${submittal}, 1, 'Tiles')`);
    await tx.execute(
      sql`select pm_grants.grant_record_access('submittal_revision', ${revision}::uuid, ${IDS.contractor}::uuid, 'originator')`,
    );
  });
  return { submittal, revision };
}

const visible = async (org: string, table: 'submittals' | 'submittal_revisions', id: string) => {
  const found = await fixture.asParty(org, (tx) =>
    tx.execute(sql`select 1 from ${sql.identifier(table)} where id = ${id}`),
  );
  return found.rows.length === 1;
};

/** Drizzle wraps the driver error, so the database's words are in its cause. */
const refusedBy = async (action: Promise<unknown>): Promise<string> => {
  try {
    await action;
  } catch (error) {
    return String((error as { cause?: unknown }).cause ?? error);
  }
  return 'not refused';
};

describe('submittal tables', () => {
  it('hides a submittal and its revision from a company without a grant', async () => {
    const { submittal, revision } = await createSubmittal();

    expect(await visible(IDS.contractor, 'submittals', submittal)).toBe(true);
    expect(await visible(IDS.consultant, 'submittals', submittal)).toBe(false);
    expect(await visible(IDS.consultant, 'submittal_revisions', revision)).toBe(false);
  });

  it('keeps a revision hidden from a company that holds the submittal only', async () => {
    const { submittal, revision } = await createSubmittal();
    await grant(IDS.contractor, 'submittal', submittal, IDS.consultant, 'reviewer');

    expect(await visible(IDS.consultant, 'submittals', submittal)).toBe(true);
    expect(await visible(IDS.consultant, 'submittal_revisions', revision)).toBe(false);

    await grant(IDS.contractor, 'submittal_revision', revision, IDS.consultant, 'reviewer');
    expect(await visible(IDS.consultant, 'submittal_revisions', revision)).toBe(true);
  });

  it('refuses a submittal that would commit without an originator', async () => {
    const insert = fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`
        insert into submittals (id, tenant_id, project_id, owner_org_id, kind, handler_user_id)
        values (${newId()}, ${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contractor}, 'mas', ${HANDLER})`),
    );

    expect(await refusedBy(insert)).toContain('has no originator grant');
  });

  it('never changes or removes an issued number', async () => {
    const { submittal } = await createSubmittal();
    const setRef = (ref: string | null) =>
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(sql`update submittals set ref = ${ref} where id = ${submittal}`),
      );
    await setRef('SUB-AAA1-0001');

    expect(await refusedBy(setRef('SUB-AAA1-0002'))).toContain('cannot change');
    expect(await refusedBy(setRef(null))).toContain('cannot change');
    const softDelete = fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`update submittals set deleted_at = now() where id = ${submittal}`),
    );
    expect(await refusedBy(softDelete)).toContain('submittals_numbered_not_deleted');
  });

  it('gives the runtime role no delete', async () => {
    const { submittal } = await createSubmittal();
    const remove = fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`delete from submittals where id = ${submittal}`),
    );

    expect(await refusedBy(remove)).toContain('permission denied');
  });

  it('counts each change on the row version', async () => {
    const { submittal } = await createSubmittal();
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`update submittals set discipline_code = 'ARC' where id = ${submittal}`),
    );
    const row = await fixture.postgres.adminPool.query<{ row_version: number }>(
      'select row_version from submittals where id = $1',
      [submittal],
    );

    expect(row.rows[0]?.row_version).toBe(2);
  });
});
