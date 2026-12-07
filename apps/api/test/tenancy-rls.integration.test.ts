import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  memberships,
  organisations,
  participants,
  projectMemberRoles,
  projectMembers,
  userInvitations,
  users,
} from '../src/platform/database/schema/index.js';
import type { Database } from '../src/platform/database/database.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';
import {
  A,
  B,
  failureMessage,
  startTenancyDatabase,
  TABLES,
  type TenancyDatabase,
  TENANT_A,
  TENANT_B,
} from './support/tenancy-database.js';

const HASH_HEX_LENGTH = 64;
const INVITATION_TTL_MS = 24 * 60 * 60 * 1000;

let fixture: TenancyDatabase;
let database: Database;
let adminPool: TenancyDatabase['adminPool'];

beforeAll(async () => {
  fixture = await startTenancyDatabase();
  ({ database, adminPool } = fixture);
});

afterAll(async () => {
  await fixture.stop();
});

function expectRowLevelSecurityRefusal(message: string): void {
  expect(message.toLowerCase()).toContain('row-level security');
}

describe('migration 0001_tenancy_core', () => {
  it('created every table, owned by the migrator, with RLS enabled and forced', async () => {
    const { rows } = await adminPool.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      owner: string;
    }>(
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) as owner
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = any ($1::text[]) order by c.relname`,
      [[...TABLES]],
    );

    expect(rows.map((row) => row.relname)).toEqual([...TABLES].sort());
    expect(rows.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(true);
    expect(rows.every((row) => row.owner === 'pm_migrator')).toBe(true);
  });

  it('keeps the RLS fitness function green for the new tables', async () => {
    expect(await findRlsViolations(adminPool, REVIEWED_RLS_OPTIONS)).toEqual([]);
  });

  it.each(TABLES)('%s: the runtime role holds only data privileges', async (table) => {
    const { rows } = await adminPool.query<{ privilege_type: string }>(
      `select privilege_type from information_schema.role_table_grants
        where grantee = 'pm_app' and table_name = $1 order by privilege_type`,
      [table],
    );

    expect(rows.map((row) => row.privilege_type)).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
  });
});

describe.each(TABLES)('tenant isolation on %s', (table) => {
  const relation = sql.raw(`"${table}"`);

  it('tenant A sees its own rows, tenant B sees none of them', async () => {
    const asA = await database.withTenant(TENANT_A, (tx) =>
      tx.execute(sql`select tenant_id from ${relation}`),
    );
    const asB = await database.withTenant(TENANT_B, (tx) =>
      tx.execute(sql`select tenant_id from ${relation}`),
    );

    expect(asA.rows.length).toBeGreaterThan(0);
    expect(asA.rows.every((row) => row['tenant_id'] === TENANT_A)).toBe(true);
    expect(asB.rows.every((row) => row['tenant_id'] === TENANT_B)).toBe(true);
  });

  it('a query without tenant context returns no rows', async () => {
    const result = await database.client.execute(sql`select 1 from ${relation}`);

    expect(result.rows).toEqual([]);
  });

  it("tenant B cannot update tenant A's rows", async () => {
    const updated = await database.withTenant(TENANT_B, (tx) =>
      tx.execute(
        sql`update ${relation} set created_at = now() where tenant_id = ${TENANT_A}::uuid returning id`,
      ),
    );

    expect(updated.rows).toEqual([]);
  });

  it("tenant B cannot delete tenant A's rows", async () => {
    const deleted = await database.withTenant(TENANT_B, (tx) =>
      tx.execute(sql`delete from ${relation} where tenant_id = ${TENANT_A}::uuid returning id`),
    );
    const survivors = await database.withTenant(TENANT_A, (tx) =>
      tx.execute(sql`select id from ${relation}`),
    );

    expect(deleted.rows).toEqual([]);
    expect(survivors.rows.length).toBeGreaterThan(0);
  });

  it('refuses to move a row to another tenant by updating tenant_id', async () => {
    const attempt = database.withTenant(TENANT_A, (tx) =>
      tx.execute(sql`update ${relation} set tenant_id = ${TENANT_B}::uuid`),
    );

    expectRowLevelSecurityRefusal(await failureMessage(attempt));
  });
});

describe('inserting with a mismatched tenant_id is refused', () => {
  // Each insert names real tenant-A references but tenant B as the owner, inside tenant A's context.
  const attempts: readonly [
    string,
    (tx: Parameters<Parameters<Database['withTenant']>[1]>[0]) => Promise<unknown>,
  ][] = [
    ['users', (tx) => tx.insert(users).values({ tenantId: TENANT_B, displayName: 'Smuggled' })],
    [
      'organisations',
      (tx) =>
        tx
          .insert(organisations)
          .values({ tenantId: TENANT_B, legalNameEn: 'Smuggled', partyTypes: ['developer'] }),
    ],
    [
      'memberships',
      (tx) =>
        tx
          .insert(memberships)
          .values({ tenantId: TENANT_B, userId: A.otherUser, organisationId: A.organisation }),
    ],
    [
      'participants',
      (tx) =>
        tx.insert(participants).values({
          tenantId: TENANT_B,
          projectId: A.project,
          organisationId: A.organisation,
          partyType: 'lead_consultant',
        }),
    ],
    [
      'project_members',
      (tx) =>
        tx.insert(projectMembers).values({
          tenantId: TENANT_B,
          projectId: A.project,
          userId: A.otherUser,
          participantId: A.participant,
        }),
    ],
    [
      'project_member_roles',
      (tx) =>
        tx.insert(projectMemberRoles).values({
          tenantId: TENANT_B,
          projectMemberId: A.projectMember,
          roleKey: 'smuggler',
        }),
    ],
    [
      'user_invitations',
      (tx) =>
        tx.insert(userInvitations).values({
          tenantId: TENANT_B,
          userId: A.otherUser,
          tokenHash: 'f'.repeat(HASH_HEX_LENGTH),
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        }),
    ],
  ];

  it.each(attempts)('%s', async (_table, insert) => {
    const attempt = database.withTenant(TENANT_A, insert);

    expectRowLevelSecurityRefusal(await failureMessage(attempt));
  });
});

describe('cross-tenant references are impossible even for the table owner', () => {
  // Superuser inserts bypass RLS, so these prove the composite (tenant_id, id) foreign keys alone.
  it.each([
    [
      'an invitation pointing at another tenant user',
      `insert into user_invitations (tenant_id, user_id, token_hash, expires_at) values ('${TENANT_A}', '${B.user}', '${'e'.repeat(HASH_HEX_LENGTH)}', now() + interval '1 day')`,
    ],
    [
      'a membership pointing at another tenant user',
      `insert into memberships (tenant_id, user_id, organisation_id) values ('${TENANT_A}', '${B.user}', '${A.organisation}')`,
    ],
    [
      'a participant pointing at another tenant project',
      `insert into participants (tenant_id, project_id, organisation_id, party_type) values ('${TENANT_A}', '${B.project}', '${A.organisation}', 'lead_consultant')`,
    ],
    [
      'an organisation whose parent belongs to another tenant',
      `insert into organisations (tenant_id, legal_name_en, party_types, parent_org_id) values ('${TENANT_A}', 'X', '{developer}', '${B.organisation}')`,
    ],
    [
      'a role pointing at another tenant project member',
      `insert into project_member_roles (tenant_id, project_member_id, role_key) values ('${TENANT_A}', '${B.projectMember}', 'x')`,
    ],
  ])('%s', async (_label, statement) => {
    await expect(adminPool.query(statement)).rejects.toThrow('foreign key');
  });
});

describe('participant uniqueness (R-22)', () => {
  it('R-22 counts live rows only: a removed or soft-deleted participant does not block a new one', async () => {
    const insert = (partyType: string) =>
      adminPool.query(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status) values ($1, $2, $3, $4, 'invited') returning id`,
        [TENANT_A, A.project, A.organisation, partyType],
      );
    const first = await insert('developer');
    const firstId = (first.rows[0] as { id: string }).id;

    await expect(insert('developer')).rejects.toThrow(
      'participants_project_organisation_party_live_unique',
    );
    await adminPool.query(`update participants set status = 'removed' where id = $1`, [firstId]);
    const second = await insert('developer');
    await expect(insert('developer')).rejects.toThrow(
      'participants_project_organisation_party_live_unique',
    );
    const secondId = (second.rows[0] as { id: string }).id;
    await adminPool.query(`update participants set deleted_at = now() where id = $1`, [secondId]);
    await expect(insert('developer')).resolves.toBeDefined();
  });
});
