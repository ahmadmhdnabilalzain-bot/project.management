import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createVerifiedSignIn } from '../src/platform/auth/verified-sign-in.js';
import type { Database } from '../src/platform/database/database.js';
import { findRlsViolations, RLS_ALLOWLIST, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';
import {
  A,
  B,
  failureMessage,
  IDENTITIES,
  startTenancyDatabase,
  type TenancyDatabase,
  TENANT_A,
  TENANT_B,
} from './support/tenancy-database.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { createLinkedUser, createUserService } from './support/user-linking.js';

const NEW_SUBJECT = 'e1e1e1e1-0000-4000-8000-000000000001';
const SHARED_SUBJECT = 'e2e2e2e2-0000-4000-8000-000000000002';
const UNKNOWN_IDENTITY = 'e3e3e3e3-0000-4000-8000-000000000003';
const FUNCTIONS = [
  'register_identity_tenant(uuid)',
  'unregister_identity_tenant(uuid)',
  'tenants_for_identity(uuid)',
] as const;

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

/** Set by the tests that create them, for the ones that follow. */
let newIdentityId: string;
let sharedIdentityId: string;

const users = () => createUserService(database, createFakeLogger().logger);
const contextA = { tenantId: TENANT_A, actorUserId: A.user };
const contextB = { tenantId: TENANT_B, actorUserId: null };

/** What the runtime role sees when it asks the login index which tenants an identity is in. */
async function tenantsOf(identity: string): Promise<string[]> {
  const result = await database.client.execute<{ tenants_for_identity: string }>(
    sql`select tenants_for_identity(${identity}::uuid)`,
  );
  return result.rows.map((row) => row.tenants_for_identity);
}

describe('identity_tenant is closed to the runtime role', () => {
  it.each([
    ['select', 'select * from identity_tenant'],
    [
      'insert',
      `insert into identity_tenant (identity_id, tenant_id) values (gen_random_uuid(), '${TENANT_A}')`,
    ],
    ['update', 'update identity_tenant set created_at = now()'],
    ['delete', 'delete from identity_tenant'],
  ])('pm_app cannot %s directly, even inside a tenant transaction', async (_verb, statement) => {
    const attempt = database.withTenant(TENANT_A, (tx) => tx.execute(sql.raw(statement)));

    expect((await failureMessage(attempt)).toLowerCase()).toContain('permission denied');
  });

  it('pm_app holds no privilege on the table at all, and the migrator owns it', async () => {
    const grants = await adminPool.query(
      `select privilege_type from information_schema.role_table_grants
        where grantee = 'pm_app' and table_name = 'identity_tenant'`,
    );
    const owner = await adminPool.query<{ owner: string }>(
      `select pg_get_userbyid(relowner) as owner from pg_class where relname = 'identity_tenant'`,
    );

    expect(grants.rows).toEqual([]);
    expect(owner.rows[0]?.owner).toBe('pm_migrator');
  });
});

describe('the three functions are locked down', () => {
  it.each(FUNCTIONS)('%s is SECURITY DEFINER with a pinned search_path', async (signature) => {
    const { rows } = await adminPool.query<{ prosecdef: boolean; proconfig: string[] | null }>(
      'select prosecdef, proconfig from pg_proc where oid = $1::regprocedure',
      [signature],
    );

    expect(rows[0]?.prosecdef).toBe(true);
    expect(rows[0]?.proconfig).toContain('search_path=pg_catalog, pg_temp');
  });

  it('tenants_for_identity is STABLE and returns a set of uuids', async () => {
    const { rows } = await adminPool.query<{
      provolatile: string;
      proretset: boolean;
      ret: string;
    }>(
      `select provolatile, proretset, prorettype::regtype::text as ret
         from pg_proc where oid = 'tenants_for_identity(uuid)'::regprocedure`,
    );

    expect(rows[0]).toEqual({ provolatile: 's', proretset: true, ret: 'uuid' });
  });

  it.each(FUNCTIONS)('%s: EXECUTE for pm_app, not for PUBLIC', async (signature) => {
    await adminPool.query(
      `do $$ begin create role pm_probe nologin; exception when duplicate_object then null; end $$`,
    );
    const { rows } = await adminPool.query<{ app: boolean; anyone: boolean }>(
      `select has_function_privilege('pm_app', $1, 'execute') as app,
              has_function_privilege('pm_probe', $1, 'execute') as anyone`,
      [signature],
    );

    expect(rows[0]).toEqual({ app: true, anyone: false });
  });
});

describe('registration uses the transaction tenant', () => {
  it('the writer takes no tenant argument: a two-argument call does not exist', async () => {
    const attempt = database.withTenant(TENANT_A, (tx) =>
      tx.execute(sql`select register_identity_tenant(${IDENTITIES['A']}::uuid, ${TENANT_B}::uuid)`),
    );

    expect((await failureMessage(attempt)).toLowerCase()).toContain('does not exist');
  });

  it('refuses to run outside a tenant transaction', async () => {
    const attempt = database.client.execute(
      sql`select register_identity_tenant(${IDENTITIES['A']}::uuid)`,
    );

    expect(await failureMessage(attempt)).toContain('tenant-scoped transaction');
  });

  it('a tenant cannot index an identity none of its own users holds', async () => {
    const attempt = database.withTenant(TENANT_B, (tx) =>
      tx.execute(sql`select register_identity_tenant(${IDENTITIES['A']}::uuid)`),
    );

    expect(await failureMessage(attempt)).toContain('no live user of this tenant');
    expect(await tenantsOf(IDENTITIES['A'] ?? '')).toEqual([TENANT_A]);
  });

  it('accepting an invitation registers the identity under that tenant only', async () => {
    const nour = await createLinkedUser(users(), contextA, {
      displayName: 'Nour',
      subject: NEW_SUBJECT,
      organisationId: A.organisation,
    });
    newIdentityId = nour.identityId ?? '';

    expect(await tenantsOf(newIdentityId)).toEqual([TENANT_A]);
  });

  it('the same login in two tenants is indexed under both', async () => {
    const rami = { displayName: 'Rami', subject: SHARED_SUBJECT };
    const inA = await createLinkedUser(users(), contextA, {
      ...rami,
      organisationId: A.organisation,
    });
    const inB = await createLinkedUser(users(), contextB, {
      ...rami,
      organisationId: B.organisation,
    });
    sharedIdentityId = inA.identityId ?? '';

    expect(inB.identityId).toBe(sharedIdentityId);
    expect(await tenantsOf(sharedIdentityId)).toEqual([TENANT_A, TENANT_B].sort());
  });
});

describe('tenants_for_identity', () => {
  it('returns the right set: seeded logins, and nothing for an unknown one', async () => {
    expect(await tenantsOf(IDENTITIES['A'] ?? '')).toEqual([TENANT_A]);
    expect(await tenantsOf(IDENTITIES['B'] ?? '')).toEqual([TENANT_B]);
    expect(await tenantsOf(UNKNOWN_IDENTITY)).toEqual([]);
  });

  it('is reachable through the service without any tenant context, and returns ids only', async () => {
    await expect(users().tenantsForIdentity(IDENTITIES['A']?.toUpperCase() ?? '')).resolves.toEqual(
      [TENANT_A],
    );
  });
});

describe('invitation acceptance and user removal keep the index in step', () => {
  const LINKED_SUBJECT = 'e4e4e4e4-0000-4000-8000-000000000004';
  const signIn = (subject: string, address: string) =>
    createVerifiedSignIn({
      issuer: 'https://idp.example.test/realms/pm',
      subject,
      verifiedAddress: address,
    });

  it('links on acceptance, refuses a second invitation for a linked user, and unregisters on removal', async () => {
    const user = await users().createUser(contextB, { displayName: 'Dana' });
    const invitee = { organisationId: B.organisation, address: 'dana@example.test' };

    const { token } = await users().inviteUser(contextB, user.id, invitee);
    const linked = await users().acceptInvitation(signIn(LINKED_SUBJECT, invitee.address), token);
    const linkedId = linked.identityId ?? '';
    expect(await tenantsOf(linkedId)).toEqual([TENANT_B]);
    await expect(users().inviteUser(contextB, user.id, invitee)).rejects.toMatchObject({
      rule: 'DUPLICATE',
    });

    await users().removeUser(contextB, user.id);
    expect(await tenantsOf(linkedId)).toEqual([]);
    const row = await adminPool.query<{ identity_id: string | null; deleted_at: Date | null }>(
      'select identity_id, deleted_at from users where id = $1',
      [user.id],
    );
    expect(row.rows[0]?.identity_id).toBeNull();
    expect(row.rows[0]?.deleted_at).not.toBeNull();
  });

  it('removing one tenant user keeps the identity indexed under the other tenant', async () => {
    const [inA] = await adminPool
      .query<{
        id: string;
      }>(`select id from users where tenant_id = $1 and identity_id = $2`, [
        TENANT_A,
        sharedIdentityId,
      ])
      .then((result) => result.rows);

    await users().removeUser(contextA, inA?.id ?? '');

    expect(await tenantsOf(sharedIdentityId)).toEqual([TENANT_B]);
  });

  it('a failed link rolls the index and the invitation back with it (same transaction)', async () => {
    const user = await users().createUser(contextA, { displayName: 'Faris' });
    const invitee = { organisationId: A.organisation, address: 'faris@example.test' };
    const { token } = await users().inviteUser(contextA, user.id, invitee);
    // Another live user of tenant A already holds this identity, so the link is refused.
    await expect(
      users().acceptInvitation(signIn(NEW_SUBJECT, invitee.address), token),
    ).rejects.toMatchObject({
      rule: 'INVITATION_INVALID',
    });
    const invitation = await adminPool.query<{ used_at: Date | null }>(
      'select used_at from user_invitations where user_id = $1',
      [user.id],
    );
    expect(invitation.rows[0]?.used_at).toBeNull();

    expect(await tenantsOf(newIdentityId)).toEqual([TENANT_A]);
    const row = await adminPool.query<{ identity_id: string | null }>(
      'select identity_id from users where id = $1',
      [user.id],
    );
    expect(row.rows[0]?.identity_id).toBeNull();
  });
});

describe('RLS fitness allow-list', () => {
  it('flags the global tables without their allow-list entries', async () => {
    const violations = await findRlsViolations(adminPool, {
      ...REVIEWED_RLS_OPTIONS,
      allowlist: {},
    });

    expect(violations.map((violation) => violation.table)).toEqual([
      'public.identity_tenant',
      'public.installation',
      'public.session_key',
    ]);
  });

  it('is green with the reviewed allow-list, whose entry cites ADR-0005 Amendment 1', async () => {
    expect(await findRlsViolations(adminPool, REVIEWED_RLS_OPTIONS)).toEqual([]);
    expect(RLS_ALLOWLIST['public.identity_tenant']).toContain('ADR-0005 Amendment 1');
  });

  it('allow-lists exactly the reviewed global tables: login index, installation and session keys', () => {
    expect(Object.keys(RLS_ALLOWLIST).sort()).toEqual([
      'public.identity_tenant',
      'public.installation',
      'public.session_key',
    ]);
  });
});
