import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessModeOf,
  IDS,
  newId,
  startGrantsFixture,
  type GrantsFixture,
} from './grants-fixture.js';
import { grantHelpers, grantSql, revokeSql, sorted, sqlState } from './grants-helpers.js';
import { SAMPLE_RECORD_TYPE } from './sample-grt-table.js';
import {
  EITHER_MODE_TYPES,
  PARTY_TYPES,
} from '../../src/platform/database/schema/tenancy-enums.js';

// The two SECURITY DEFINER functions, grant_record_access and revoke_record_access, against the real
// migrated schema as pm_app: who may grant and revoke, what each refusal is, and that pm_app has no
// direct write path to the grant store.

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
const grantRows = (record: string) => helpers.grantRows(record);

describe('grant_record_access', () => {
  it('lets the originator grant, and is idempotent for the same role', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    expect(await grantAs(IDS.contractor, record, IDS.consultant, 'addressee')).toBe(true);
    expect(await grantAs(IDS.contractor, record, IDS.consultant, 'addressee')).toBe(false);
    expect(await grantRows(record)).toEqual(
      sorted([`${IDS.contractor}:originator`, `${IDS.consultant}:addressee`]),
    );
  });

  it('refuses a party that neither owns the record nor holds its originator grant (GR005)', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'reviewer');

    // A reviewer, a copy holder and a party with no grant at all cannot grant.
    await expect(grantAs(IDS.consultant, record, IDS.client, 'copy')).rejects.toMatchObject(
      sqlState('GR005'),
    );
    await expect(grantAs(IDS.client, record, IDS.client, 'originator')).rejects.toMatchObject(
      sqlState('GR005'),
    );
    expect(await grantRows(record)).toEqual(
      sorted([`${IDS.contractor}:originator`, `${IDS.consultant}:reviewer`]),
    );
  });

  it('does not let another party claim the originator of a record that already has grants', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    await expect(
      grantAs(IDS.consultant, record, IDS.consultant, 'originator'),
    ).rejects.toMatchObject(sqlState('GR005'));
  });

  it('refuses a grantee that is not a participant of the project (GR006)', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    for (const grantee of [
      IDS.outsider, // an organisation of the tenant with no participation
      IDS.removed, // a participant whose participation was removed
      IDS.otherTenantContractor, // an organisation of another tenant
    ]) {
      await expect(grantAs(IDS.contractor, record, grantee, 'copy')).rejects.toMatchObject(
        sqlState('GR006'),
      );
    }
    expect(await grantRows(record)).toEqual([`${IDS.contractor}:originator`]);
  });

  it('refuses a grantee that already holds another role (GR007)', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'copy');

    await expect(grantAs(IDS.contractor, record, IDS.consultant, 'reviewer')).rejects.toMatchObject(
      sqlState('GR007'),
    );
  });

  it('refuses a record that does not exist in this project (GR004), and a record type that is not declared (GR003)', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    await expect(grantAs(IDS.contractor, newId(), IDS.consultant, 'copy')).rejects.toMatchObject(
      sqlState('GR004'),
    );
    // The record exists, but in project A1: another project's scope cannot grant on it.
    await expect(
      fixture.asParty(
        IDS.contractor,
        (tx) => tx.execute(grantSql(record, IDS.consultant, 'copy')),
        {
          projectId: IDS.projectA2,
        },
      ),
    ).rejects.toMatchObject(sqlState('GR004'));
    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(grantSql(record, IDS.consultant, 'copy', 'participants')),
      ),
    ).rejects.toMatchObject(sqlState('GR003'));
  });

  it('refuses a transaction without a project and party scope (GR001) and malformed arguments (GR002)', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    await expect(
      fixture.database.withTenant(IDS.tenantA, (tx) =>
        tx.execute(grantSql(record, IDS.consultant, 'copy')),
      ),
    ).rejects.toMatchObject(sqlState('GR001'));
    await expect(
      fixture.database.withScope({ tenantId: IDS.tenantA, projectId: IDS.projectA1 }, (tx) =>
        tx.execute(grantSql(record, IDS.consultant, 'copy')),
      ),
    ).rejects.toMatchObject(sqlState('GR001'));
    await expect(grantAs(IDS.contractor, record, IDS.consultant, 'owner')).rejects.toMatchObject(
      sqlState('GR002'),
    );
    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(grantSql(record, IDS.consultant, 'copy', 'Not-A-Type')),
      ),
    ).rejects.toMatchObject(sqlState('GR002'));
  });
});

describe('record-only organisations (L-061)', () => {
  /** A fresh organisation taking part in project A1 once per given party type. */
  async function participantAs(
    partyTypes: readonly string[],
    modeOf: (partyType: string) => string = accessModeOf,
  ): Promise<string> {
    const orgId = newId();
    const admin = fixture.postgres.adminPool;
    await admin.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Party', $3::text[])`,
      [orgId, IDS.tenantA, partyTypes],
    );
    for (const partyType of partyTypes) {
      await admin.query(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
         values ($1, $2, $3, $4, 'active', $5)`,
        [IDS.tenantA, IDS.projectA1, orgId, partyType, modeOf(partyType)],
      );
    }
    return orgId;
  }

  async function grantToNewNote(orgId: string): Promise<unknown> {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    return fixture.asParty(IDS.contractor, (tx) => tx.execute(grantSql(record, orgId, 'copy')));
  }

  it.each(PARTY_TYPES)('grants a %s participant only if it can log in', async (partyType) => {
    const attempt = grantToNewNote(await participantAs([partyType]));

    if (accessModeOf(partyType) === 'user') {
      await expect(attempt).resolves.toBeDefined();
    } else {
      await expect(attempt).rejects.toMatchObject(sqlState('GR012'));
    }
  });

  // The participation decides, not the type: a type that allows both modes is refused without a login.
  it.each(EITHER_MODE_TYPES)('refuses a %s participant recorded without a login', async (type) => {
    const orgId = await participantAs([type], () => 'record_only');

    await expect(grantToNewNote(orgId)).rejects.toMatchObject(sqlState('GR012'));
  });

  it('grants an organisation that is a supplier and also a contractor on the project', async () => {
    const orgId = await participantAs(['supplier', 'main_contractor']);

    await expect(grantToNewNote(orgId)).resolves.toBeDefined();
  });

  it('leaves the record to the main contractor who acts for a subcontractor', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(grantSql(record, IDS.subcontractor, 'addressee')),
      ),
    ).rejects.toMatchObject(sqlState('GR012'));
    expect(await fixture.visibleNotes(IDS.contractor)).toContain(record);
    expect(await fixture.visibleNotes(IDS.subcontractor)).not.toContain(record);
  });
});

describe('revoke_record_access', () => {
  it('lets the originator revoke, and reports false when there was nothing to revoke', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'copy');

    expect(await revokeAs(IDS.contractor, record, IDS.consultant)).toBe(true);
    expect(await revokeAs(IDS.contractor, record, IDS.consultant)).toBe(false);
  });

  it('refuses a party that does not hold the originator grant (GR005)', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'reviewer');

    await expect(revokeAs(IDS.consultant, record, IDS.contractor)).rejects.toMatchObject(
      sqlState('GR005'),
    );
    await expect(revokeAs(IDS.client, record, IDS.consultant)).rejects.toMatchObject(
      sqlState('GR005'),
    );
    expect(await grantRows(record)).toHaveLength(2);
  });

  it('keeps at least one originator (GR008), but lets one of two go', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    await expect(revokeAs(IDS.contractor, record, IDS.contractor)).rejects.toMatchObject(
      sqlState('GR008'),
    );
    await grantAs(IDS.contractor, record, IDS.consultant, 'originator');
    expect(await revokeAs(IDS.contractor, record, IDS.contractor)).toBe(true);
    expect(await grantRows(record)).toEqual([`${IDS.consultant}:originator`]);
  });

  it('cannot be raced past the last-originator rule by two concurrent revokes', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'originator');
    const database = fixture.postgres.createAppDatabase(4);
    const as = (caller: string, target: string) =>
      database.withScope(
        { tenantId: IDS.tenantA, projectId: IDS.projectA1, partyOrgId: caller },
        (tx) => tx.execute(revokeSql(record, target)),
      );

    const outcomes = await Promise.allSettled([
      as(IDS.contractor, IDS.consultant),
      as(IDS.consultant, IDS.contractor),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect((await grantRows(record)).filter((row) => row.endsWith(':originator'))).toHaveLength(1);
  });
});

describe('who can write the grant store', () => {
  it('has no write path for pm_app: INSERT, UPDATE and DELETE are all refused', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    const direct = (statement: ReturnType<typeof sql>) =>
      fixture.asParty(IDS.contractor, (tx) => tx.execute(statement));

    await expect(
      direct(sql`insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
        values (${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${record}, ${IDS.client}, 'copy', ${IDS.contractor})`),
    ).rejects.toMatchObject(sqlState('42501'));
    await expect(
      direct(sql`update record_party_grant set grant_role = 'copy' where record_id = ${record}`),
    ).rejects.toMatchObject(sqlState('42501'));
    await expect(
      direct(sql`delete from record_party_grant where record_id = ${record}`),
    ).rejects.toMatchObject(sqlState('42501'));
  });

  it('lets every party of the project read the grant rows (class WSH), and nobody of another project', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'reviewer');

    const asClient = await fixture.asParty(IDS.client, (tx) =>
      tx.execute<{ org_id: string }>(
        sql`select org_id from record_party_grant where record_id = ${record} order by org_id`,
      ),
    );
    const otherProject = await fixture.asParty(
      IDS.contractor,
      (tx) => tx.execute(sql`select 1 from record_party_grant where record_id = ${record}`),
      { projectId: IDS.projectA2 },
    );

    expect(asClient.rows.map((row) => row.org_id)).toEqual([IDS.contractor, IDS.consultant].sort());
    expect(otherProject.rows).toEqual([]);
  });
});
