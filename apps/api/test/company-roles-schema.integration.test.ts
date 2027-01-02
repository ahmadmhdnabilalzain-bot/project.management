import { type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompanyPeopleRepository } from '../src/modules/tenancy/repositories/company-people.repository.js';
import { CompanyRoleRepository } from '../src/modules/tenancy/repositories/company-role.repository.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import {
  A,
  B,
  startTenancyDatabase,
  type TenancyDatabase,
  TENANT_A,
} from './support/tenancy-database.js';

let fixture: TenancyDatabase;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
});

afterAll(async () => {
  await fixture.stop();
});

const admin = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);
const grant = (roleKey: string) =>
  admin(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key) values ($1, $2, $3)`,
    [TENANT_A, A.membership, roleKey],
  );
const owned = (value: boolean, organisationId = A.organisation) =>
  admin(`update organisations set tenant_owned = $1 where id = $2`, [value, organisationId]);

// Run in order: each step builds on the company of the one before.
describe('company roles in the database (RULINGS 15)', () => {
  it('takes the two staff roles, in any company (RULINGS 29)', async () => {
    await expect(grant('hr_officer')).resolves.toBeDefined();
    await expect(grant('timekeeper_hr')).resolves.toBeDefined();
  });

  it("takes the four finance roles, for a company's own books", async () => {
    for (const role of [
      'finance_manager',
      'developer_finance',
      'consultant_finance',
      'tax_officer',
    ]) {
      await expect(grant(role)).resolves.toBeDefined();
    }
  });

  it('holds a closed list of role keys', async () => {
    await expect(grant('site_engineer')).rejects.toMatchObject({
      constraint: 'organisation_member_roles_role_key_valid',
    });
    await expect(grant('organisation_admin')).resolves.toBeDefined();
    await expect(grant('organisation_admin')).rejects.toMatchObject({
      constraint: 'organisation_member_roles_member_role_unique',
    });
  });

  it('gives a host-only role in the host company alone', async () => {
    await expect(grant('tenant_admin')).rejects.toMatchObject({
      constraint: 'organisation_member_roles_host_only',
    });
    await owned(true);
    await expect(grant('tenant_admin')).resolves.toBeDefined();
    await expect(grant('read_only_auditor')).resolves.toBeDefined();
  });

  it('marks one host company per tenant and never takes the mark back', async () => {
    const other = '7a000000-0000-4000-8000-000000000001';
    await admin(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Second', '{main_contractor}')`,
      [other, TENANT_A],
    );

    await expect(owned(true, other)).rejects.toMatchObject({
      constraint: 'organisations_one_tenant_owned',
    });
    await expect(owned(false)).rejects.toMatchObject({
      constraint: 'organisations_tenant_owned_stays',
    });
    // Another tenant has its own host.
    await expect(owned(true, B.organisation)).resolves.toBeDefined();
  });

  /** As the runtime role, in tenant A. */
  const asApp = (statement: SQL) =>
    fixture.database.withTenant(TENANT_A, (tx) => tx.execute(statement));
  const refused = (constraint: string) => ({ cause: { constraint } });

  it('lets no running process mark a host, by an insert or an update', async () => {
    await expect(
      asApp(sql`insert into organisations (tenant_id, legal_name_en, party_types, tenant_owned)
                values (${TENANT_A}, 'Third', '{developer}', true)`),
    ).rejects.toMatchObject(refused('organisations_tenant_owned_operator'));
    await expect(
      asApp(sql`update organisations set tenant_owned = true
                 where id = '7a000000-0000-4000-8000-000000000001'`),
    ).rejects.toMatchObject(refused('organisations_tenant_owned_operator'));
  });

  it('keeps the host company: it is neither deleted nor soft-deleted', async () => {
    await expect(
      asApp(sql`update organisations set deleted_at = now() where id = ${A.organisation}`),
    ).rejects.toMatchObject(refused('organisations_tenant_owned_live'));
    // pm_app holds no DELETE; the database keeps the company from the owner too.
    await expect(
      admin(`delete from organisations where id = $1`, [A.organisation]),
    ).rejects.toMatchObject({ constraint: 'organisations_tenant_owned_kept' });
  });

  it.each(['user_id', 'organisation_id'])(
    'never changes the %s of a membership',
    async (column) => {
      await expect(
        asApp(
          sql`update memberships set ${sql.identifier(column)} = gen_random_uuid()
             where id = ${A.membership}`,
        ),
      ).rejects.toMatchObject(refused('memberships_holder_stays'));
    },
  );

  it('still takes a staff role on a project seat, which fails on the seat alone', async () => {
    await expect(
      asApp(sql`insert into project_member_roles (tenant_id, project_member_id, role_key)
                values (${TENANT_A}, gen_random_uuid(), 'hr_officer')`),
    ).rejects.toMatchObject(refused('project_member_roles_member_fk'));
  });

  it('refuses a company role as a role of a project seat', async () => {
    await expect(
      asApp(sql`insert into project_member_roles (tenant_id, project_member_id, role_key)
                values (${TENANT_A}, gen_random_uuid(), 'tenant_admin')`),
    ).rejects.toMatchObject(refused('project_member_roles_not_company_role'));
  });
});

describe('two companies of one tenant', () => {
  const repository = new CompanyRoleRepository();
  const other = '7a000000-0000-4000-8000-000000000002';
  const theirs = '7a000000-0000-4000-8000-000000000003';
  const inTenant = <T>(work: (tx: TenantTransaction) => Promise<T>) =>
    fixture.database.withTenant(TENANT_A, work);

  beforeAll(async () => {
    await admin(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Rival', '{main_contractor}')`,
      [other, TENANT_A],
    );
    await admin(
      `insert into memberships (id, tenant_id, user_id, organisation_id)
       select $1, tenant_id, user_id, $2 from memberships where id = $3`,
      [theirs, other, A.membership],
    );
  });

  it('are never read through each other', async () => {
    const listed = await inTenant((tx) =>
      new CompanyPeopleRepository().members(tx, A.organisation, { after: undefined, limit: 100 }),
    );
    const locked = await inTenant((tx) => repository.lock(tx, A.organisation, theirs));

    expect(listed.map((row) => row.membershipId)).not.toContain(theirs);
    expect(locked).toBeUndefined();
    expect(await inTenant((tx) => repository.lock(tx, other, theirs))).toBeDefined();
  });

  it('see nothing of another tenant', async () => {
    const rows = await inTenant((tx) => repository.rolesOf(tx, [B.membership]));
    const found = await inTenant((tx) => repository.lock(tx, B.organisation, B.membership));

    expect(rows).toEqual([]);
    expect(found).toBeUndefined();
  });
});
