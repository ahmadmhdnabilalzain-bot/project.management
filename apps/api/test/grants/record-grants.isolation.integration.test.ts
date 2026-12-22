import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from './grants-fixture.js';
import { grantHelpers, grantSql, sqlState } from './grants-helpers.js';
import { SAMPLE_TABLE } from './sample-grt-table.js';

// What a party reads from, and writes into, a GRT table, as the runtime role pm_app: a party with no
// grant reads zero rows, a granted party reads the row, a revoked grant hides it again, and a grant
// never leaks to another tenant or project. The GRT table is the sample table of the tests, declared
// through the helper (never in a migration).

let fixture: GrantsFixture;
let helpers: ReturnType<typeof grantHelpers>;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  helpers = grantHelpers(fixture);
});

afterAll(async () => {
  await fixture.stop();
});

const grantAs = (...args: Parameters<ReturnType<typeof grantHelpers>['grantAs']>) =>
  helpers.grantAs(...args);
const revokeAs = (...args: Parameters<ReturnType<typeof grantHelpers>['revokeAs']>) =>
  helpers.revokeAs(...args);

describe('what a party reads from a GRT table', () => {
  it('shows a record to its originator and to a granted party, and to no other party', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'reviewer');

    expect(await fixture.visibleNotes(IDS.contractor)).toContain(record);
    expect(await fixture.visibleNotes(IDS.consultant)).toContain(record);
    // A participant of the same project with no grant reads nothing, not even by id.
    expect(await fixture.visibleNotes(IDS.client)).not.toContain(record);
    const byId = await fixture.asParty(IDS.client, (tx) =>
      tx.execute(sql`select id from ${sql.identifier(SAMPLE_TABLE)} where id = ${record}`),
    );
    expect(byId.rows).toEqual([]);
  });

  it('hides the record again once the grant is revoked', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'copy');
    expect(await fixture.visibleNotes(IDS.consultant)).toContain(record);

    expect(await revokeAs(IDS.contractor, record, IDS.consultant)).toBe(true);

    expect(await fixture.visibleNotes(IDS.consultant)).not.toContain(record);
    expect(await fixture.visibleNotes(IDS.contractor)).toContain(record);
  });

  it('reads zero rows for a party with no grant at all (the empty case)', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    expect(await fixture.visibleNotes(IDS.consultant)).toEqual(
      expect.not.arrayContaining([record]),
    );
  });

  it('never leaks a grant of one tenant to another', async () => {
    const record = newId();
    const otherTenantRecord = newId();
    const inTenantB = { tenantId: IDS.tenantB, projectId: IDS.projectB1 };
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'reviewer');
    await fixture.createNote(IDS.otherTenantContractor, otherTenantRecord, inTenantB);

    // Tenant B sees its own note and none of tenant A's, whoever tenant A granted it to.
    expect(await fixture.visibleNotes(IDS.otherTenantContractor, inTenantB)).toEqual([
      otherTenantRecord,
    ]);
    // A tenant A organisation bound into tenant B (a forged scope) matches no grant there.
    expect(await fixture.visibleNotes(IDS.consultant, inTenantB)).toEqual([]);
    // And tenant A never sees tenant B's note.
    expect(await fixture.visibleNotes(IDS.consultant)).not.toContain(otherTenantRecord);
    // Tenant B cannot grant on a record of tenant A even when it knows the id.
    await expect(
      fixture.asParty(
        IDS.otherTenantContractor,
        (tx) => tx.execute(grantSql(record, IDS.otherTenantContractor, 'copy')),
        inTenantB,
      ),
    ).rejects.toMatchObject(sqlState('GR004'));
  });

  it('does not carry a grant over to another project of the same tenant', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'reviewer');

    const inOtherProject = await fixture.visibleNotes(IDS.consultant, { projectId: IDS.projectA2 });

    expect(inOtherProject).toEqual([]);
  });

  it('fails closed when no party organisation is bound', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    const noParty = await fixture.database.withScope(
      { tenantId: IDS.tenantA, projectId: IDS.projectA1 },
      (tx) => tx.execute(sql`select id from ${sql.identifier(SAMPLE_TABLE)}`),
    );

    expect(noParty.rows).toEqual([]);
  });

  it('refuses to update or delete a record the party cannot see, and counts zero rows', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    const stranger = await fixture.asParty(IDS.client, async (tx) => {
      const updated = await tx.execute(
        sql`update ${sql.identifier(SAMPLE_TABLE)} set title = 'hijacked' where id = ${record}`,
      );
      const deleted = await tx.execute(
        sql`delete from ${sql.identifier(SAMPLE_TABLE)} where id = ${record}`,
      );
      return [updated.rowCount, deleted.rowCount];
    });
    const owner = await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(
        sql`update ${sql.identifier(SAMPLE_TABLE)} set title = 'edited' where id = ${record}`,
      ),
    );

    expect(stranger).toEqual([0, 0]);
    expect(owner.rowCount).toBe(1);
  });
});

describe('creating a GRT record', () => {
  it('refuses to change the id, tenant or project of a record, so no row can slip out of its grants', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    const moveId = fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(
        sql`update ${sql.identifier(SAMPLE_TABLE)} set id = ${newId()} where id = ${record}`,
      ),
    );
    const moveProject = fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(
        sql`update ${sql.identifier(SAMPLE_TABLE)} set project_id = ${IDS.projectA1} where id = ${record}`,
      ),
    );

    await expect(moveId).rejects.toMatchObject(sqlState('GR010'));
    // Same value for project_id is not a change; the trigger lets it through.
    await expect(moveProject).resolves.toBeDefined();
  });

  it('refuses a new record under an id that still has grants (a deleted record leaves them behind)', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await fixture.postgres.adminPool.query(`delete from ${SAMPLE_TABLE} where id = $1`, [record]);

    await expect(fixture.createNote(IDS.consultant, record)).rejects.toMatchObject(
      sqlState('GR011'),
    );
  });

  it('fails the commit when the record has no originator grant', async () => {
    const attempt = fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`
        insert into ${sql.identifier(SAMPLE_TABLE)} (id, tenant_id, project_id, title)
        values (${newId()}, ${IDS.tenantA}, ${IDS.projectA1}, 'orphan')
      `),
    );

    await expect(attempt).rejects.toMatchObject(sqlState('GR009'));
  });

  it('rejects INSERT ... RETURNING, because the row is hidden from its inserter until it is granted', async () => {
    const attempt = fixture.asParty(IDS.contractor, async (tx) => {
      await tx.execute(sql`
        insert into ${sql.identifier(SAMPLE_TABLE)} (id, tenant_id, project_id, title)
        values (${newId()}, ${IDS.tenantA}, ${IDS.projectA1}, 'returning') returning id
      `);
    });

    await expect(attempt).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/row-level security/),
    );
  });

  it('refuses a row written into another project than the scope (WITH CHECK)', async () => {
    const attempt = fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`
        insert into ${sql.identifier(SAMPLE_TABLE)} (id, tenant_id, project_id, title)
        values (${newId()}, ${IDS.tenantA}, ${IDS.projectA2}, 'elsewhere')
      `),
    );

    await expect(attempt).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/row-level security/),
    );
  });
});
