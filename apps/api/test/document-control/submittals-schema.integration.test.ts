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

  const change = (org: string, set: ReturnType<typeof sql>, id: string) =>
    refusedBy(
      fixture.asParty(org, (tx) =>
        tx.execute(sql`update submittal_revisions set ${set} where id = ${id}`),
      ),
    );
  const insertRevision = (org: string, submittal: string, revisionNo: number) =>
    refusedBy(
      fixture.asParty(org, async (tx) => {
        const id = newId();
        await tx.execute(sql`
          insert into submittal_revisions (id, tenant_id, project_id, owner_org_id, submittal_id, revision_no, title_en)
          values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${org}, ${submittal}, ${revisionNo}, 'Mine')`);
        await tx.execute(
          sql`select pm_grants.grant_record_access('submittal_revision', ${id}::uuid, ${org}::uuid, 'originator')`,
        );
      }),
    );
  const submit = () =>
    sql`state = 'submitted', submitted_at = now(), workflow_instance_id = ${newId()}, workflow_cycle = 1`;

  it('refuses a revision filed under another company’s submittal', async () => {
    const { submittal } = await createSubmittal();
    await grant(IDS.contractor, 'submittal', submittal, IDS.consultant, 'reviewer');
    await fixture.postgres.adminPool.query(
      `update submittal_revisions set state = 'returned' where submittal_id = $1`,
      [submittal],
    );

    expect(await insertRevision(IDS.consultant, submittal, 2)).toContain(
      'submittal_revisions_owner_submittal_fk',
    );
  });

  it('allows one draft of a submittal at a time', async () => {
    const { submittal } = await createSubmittal();

    expect(await insertRevision(IDS.contractor, submittal, 2)).toContain(
      'submittal_revisions_one_draft_uq',
    );
  });

  it('keeps a revision with its submittal, owner and number, and a numbered record with its owner', async () => {
    const { submittal, revision } = await createSubmittal();
    const other = await createSubmittal();

    for (const set of [sql`revision_no = 7`, sql`owner_org_id = ${IDS.consultant}`]) {
      expect(await change(IDS.contractor, set, revision)).toContain('stays with its submittal');
    }
    // The declared parent refuses this one first.
    expect(
      await change(IDS.contractor, sql`submittal_id = ${other.submittal}`, revision),
    ).toContain('the parent of a part of a GRT');
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`update submittals set ref = 'SUB-AAA1-0100' where id = ${submittal}`),
    );
    for (const set of [sql`kind = 'shop_drawing'`, sql`owner_org_id = ${IDS.consultant}`]) {
      const update = fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(sql`update submittals set ${set} where id = ${submittal}`),
      );
      expect(await refusedBy(update)).toContain('owner and kind');
    }
  });

  it('freezes the content of a submitted revision', async () => {
    const { revision } = await createSubmittal();
    expect(await change(IDS.contractor, submit(), revision)).toBe('not refused');

    for (const set of [
      sql`title_en = 'Other'`,
      sql`title_ar = 'آخر'`,
      sql`spec_section = '09'`,
      sql`country_of_origin = 'AE'`,
      sql`drawing_ref = 'D-1'`,
      sql`discipline_code = 'ARC'`,
      sql`subcontractor_org_id = ${IDS.contractor}`,
      sql`activity_node_id = ${newId()}`,
      sql`spec_section_id = ${newId()}`,
      sql`sample_description = 'Two tiles'`,
    ]) {
      expect(await change(IDS.contractor, set, revision)).toContain('content of a submitted');
    }
    for (const set of [
      sql`submitted_at = now() + interval '1 day'`,
      sql`workflow_cycle = 2`,
      sql`workflow_instance_id = ${newId()}`,
    ]) {
      expect(await change(IDS.contractor, set, revision)).toContain('submission of a revision');
    }
    expect(await change(IDS.contractor, sql`state = 'in_review'`, revision)).toBe('not refused');
  });

  it('returns to draft by recall only, clearing the submission', async () => {
    const { revision } = await createSubmittal();
    await change(IDS.contractor, submit(), revision);

    expect(await change(IDS.contractor, sql`state = 'draft'`, revision)).toContain(
      'a recall clears',
    );
    const recall = sql`state = 'draft', submitted_at = null, workflow_instance_id = null, workflow_cycle = null`;
    expect(await change(IDS.contractor, recall, revision)).toBe('not refused');

    await change(IDS.contractor, submit(), revision);
    await change(IDS.contractor, sql`state = 'returned'`, revision);
    expect(await change(IDS.contractor, recall, revision)).toContain('only a recall');
  });

  it('counts each change on the row version', async () => {
    const { submittal } = await createSubmittal();
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`update submittals set handler_user_id = ${HANDLER} where id = ${submittal}`),
    );
    const row = await fixture.postgres.adminPool.query<{ row_version: number }>(
      'select row_version from submittals where id = $1',
      [submittal],
    );

    expect(row.rows[0]?.row_version).toBe(2);
  });
});
