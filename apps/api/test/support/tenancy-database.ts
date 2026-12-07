import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import {
  memberships,
  organisations,
  participants,
  projectMemberRoles,
  projectMembers,
  projects,
  tenants,
  userInvitations,
  users,
} from '../../src/platform/database/schema/index.js';
import { POSTGRES_IMAGE } from './postgres-image.js';
import { createPoolShutdownGuard } from './pool-shutdown.js';

/** Keep in sync with infra/docker/docker-compose.yml. */
const ROLES_SCRIPT = fileURLToPath(
  new URL('../../../../infra/docker/postgres/init/01-roles.sql', import.meta.url),
);
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const FIXTURE_KEYS = [
  'user',
  'otherUser',
  'organisation',
  'membership',
  'project',
  'participant',
  'projectMember',
  'role',
  'invitation',
] as const;

/** One fixture set per tenant. Ids start with the prefix so a mix-up is visible in failures. */
function ids(prefix: string): Record<(typeof FIXTURE_KEYS)[number], string> {
  const entries = FIXTURE_KEYS.map(
    (key, index) =>
      [key, `${prefix}${String(index + 1)}000000-0000-4000-8000-000000000000`] as const,
  );
  return Object.fromEntries(entries) as Record<(typeof FIXTURE_KEYS)[number], string>;
}
export const A = ids('a');
export const B = ids('b');

/** Seeded login identities (UUIDs, as Keycloak issues them). Tenant A's user is also indexed. */
export const IDENTITIES: Record<string, string> = {
  A: 'a1a1a1a1-0000-4000-8000-000000000001',
  B: 'b1b1b1b1-0000-4000-8000-000000000001',
};
const HASH_HEX_LENGTH = 64;
const INVITATION_FIXTURE_TTL_MS = 24 * 60 * 60 * 1000;
const POOL_MAX = 2;
const CONCURRENT_POOL_MAX = 6;
const CONNECT_TIMEOUT_MS = 5_000;
const STATEMENT_TIMEOUT_MS = 10_000;

export const TABLES = [
  'users',
  'organisations',
  'memberships',
  'participants',
  'project_members',
  'project_member_roles',
  'user_invitations',
] as const;

export interface TenancyDatabase {
  readonly database: Database;
  /** Same role, but several pooled connections, so two requests can really overlap (race tests). */
  readonly concurrentDatabase: Database;
  /** Container superuser: fixtures and catalogue inspection. Superusers bypass RLS even when forced. */
  readonly adminPool: pg.Pool;
  stop(): Promise<void>;
}

function urlFor(container: StartedPostgreSqlContainer, role: string, password: string): string {
  return `postgres://${role}:${password}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;
}

async function seedTenant(
  adminPool: pg.Pool,
  tenantId: string,
  label: string,
  f: ReturnType<typeof ids>,
) {
  const admin = drizzle(adminPool);
  await admin.insert(tenants).values({ id: tenantId, name: `Tenant ${label}` });
  await admin.insert(users).values([
    { id: f.user, tenantId, displayName: `${label} user`, identityId: IDENTITIES[label] },
    { id: f.otherUser, tenantId, displayName: `${label} other` },
  ]);
  // The index is not reachable by the runtime role, so the fixture (superuser) fills it directly.
  await adminPool.query('insert into identity_tenant (identity_id, tenant_id) values ($1, $2)', [
    IDENTITIES[label],
    tenantId,
  ]);
  await admin.insert(userInvitations).values({
    id: f.invitation,
    tenantId,
    userId: f.otherUser,
    // Not a real token: only its hash shape matters to the fixture.
    tokenHash: label
      .toLowerCase()
      .charCodeAt(0)
      .toString(16)
      .repeat(HASH_HEX_LENGTH / 2),
    expiresAt: new Date(Date.now() + INVITATION_FIXTURE_TTL_MS),
  });
  await admin.insert(organisations).values({
    id: f.organisation,
    tenantId,
    legalNameEn: `${label} Contracting`,
    partyTypes: ['main_contractor'],
  });
  await admin
    .insert(memberships)
    .values({ id: f.membership, tenantId, userId: f.user, organisationId: f.organisation });
  await admin.insert(projects).values({ id: f.project, tenantId, name: `${label} Tower` });
  await admin.insert(participants).values({
    id: f.participant,
    tenantId,
    projectId: f.project,
    organisationId: f.organisation,
    partyType: 'main_contractor',
    status: 'active',
  });
  await admin.insert(projectMembers).values({
    id: f.projectMember,
    tenantId,
    projectId: f.project,
    userId: f.user,
    participantId: f.participant,
  });
  await admin
    .insert(projectMemberRoles)
    .values({ id: f.role, tenantId, projectMemberId: f.projectMember, roleKey: 'site_engineer' });
}

/**
 * Starts a throwaway Postgres, applies every migration from empty as the schema
 * owner, seeds tenants A and B (one row in each tenancy table) as the superuser,
 * and returns a `Database` connected as the runtime role `pm_app` with a single
 * pooled connection, so any leaked tenant setting would show up immediately.
 */
export async function startTenancyDatabase(): Promise<TenancyDatabase> {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    .withCopyFilesToContainer([
      { source: ROLES_SCRIPT, target: '/docker-entrypoint-initdb.d/01-roles.sql' },
    ])
    .start();
  const shutdown = createPoolShutdownGuard();
  const ownerPool = shutdown.watch(
    new pg.Pool({
      connectionString: urlFor(container, 'pm_migrator', 'pm_migrator_dev'),
      max: POOL_MAX,
    }),
  );
  await migrate(drizzle(ownerPool), { migrationsFolder: MIGRATIONS_FOLDER });
  const adminPool = shutdown.watch(
    new pg.Pool({ connectionString: container.getConnectionUri(), max: POOL_MAX }),
  );
  await seedTenant(adminPool, TENANT_A, 'A', A);
  await seedTenant(adminPool, TENANT_B, 'B', B);
  const database = new Database(
    createPool(
      {
        url: urlFor(container, 'pm_app', 'pm_app_dev'),
        poolMax: 1,
        connectTimeoutMs: CONNECT_TIMEOUT_MS,
        statementTimeoutMs: STATEMENT_TIMEOUT_MS,
      },
      shutdown.onIdleClientError,
    ),
    STATEMENT_TIMEOUT_MS,
  );
  const concurrentDatabase = new Database(
    createPool(
      {
        url: urlFor(container, 'pm_app', 'pm_app_dev'),
        poolMax: CONCURRENT_POOL_MAX,
        connectTimeoutMs: CONNECT_TIMEOUT_MS,
        statementTimeoutMs: STATEMENT_TIMEOUT_MS,
      },
      shutdown.onIdleClientError,
    ),
    STATEMENT_TIMEOUT_MS,
  );
  return {
    database,
    concurrentDatabase,
    adminPool,
    stop: async () => {
      shutdown.beginShutdown();
      await concurrentDatabase.onApplicationShutdown();
      await database.onApplicationShutdown();
      await ownerPool.end();
      await adminPool.end();
      await container.stop();
    },
  };
}

/** Drizzle wraps driver errors in a DrizzleQueryError; the Postgres message is its `cause`. */
export async function failureMessage(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return cause instanceof Error ? cause.message : String(error);
  }
  throw new Error('expected the statement to fail');
}
