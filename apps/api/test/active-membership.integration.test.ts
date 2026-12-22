import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseActiveMembership } from '../src/platform/authz/active-membership.js';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import {
  memberships,
  organisations,
  participants,
  projects,
  tenants,
  users,
} from '../src/platform/database/schema/index.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_TENANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORG = 'a1111111-1111-4111-8111-111111111111';
const OTHER_ORG = 'a2222222-2222-4222-8222-222222222222';
const USER = 'a3333333-3333-4333-8333-333333333333';
const PROJECTS = [
  'a4444444-4444-4444-8444-444444444444',
  'a5555555-5555-4555-8555-555555555555',
] as const;
const caller = { tenantId: TENANT, userId: USER, orgId: ORG };

let postgres: PostgresFixture;
let database: Database;
let membership: DatabaseActiveMembership;

beforeAll(async () => {
  postgres = await startPostgres();
  const admin = drizzle(postgres.adminPool);
  await admin.insert(tenants).values([
    { id: TENANT, name: 'A' },
    { id: OTHER_TENANT, name: 'B' },
  ]);
  await admin.insert(organisations).values(
    [ORG, OTHER_ORG].map((id) => ({
      id,
      tenantId: TENANT,
      legalNameEn: id,
      partyTypes: ['supervision_consultant'],
    })),
  );
  await admin.insert(users).values({ id: USER, tenantId: TENANT, displayName: 'U' });
  await admin.insert(memberships).values({ tenantId: TENANT, userId: USER, organisationId: ORG });
  const poolSettings = { poolMax: 2, connectTimeoutMs: 5_000, statementTimeoutMs: 10_000 };
  database = new Database(
    createPool({ url: postgres.urlFor('pm_app'), ...poolSettings }, (error) => {
      throw error;
    }),
    poolSettings.statementTimeoutMs,
  );
  membership = new DatabaseActiveMembership(database);
  await admin
    .insert(projects)
    .values(
      PROJECTS.map((id) => ({
        id,
        tenantId: TENANT,
        code: id.slice(0, 4).toUpperCase(),
        name: id,
      })),
    );
});

/** Appoints the caller's organisation, on one project per mode given. */
async function appoint(...modes: ('user' | 'record_only')[]): Promise<void> {
  await drizzle(postgres.adminPool)
    .insert(participants)
    .values(
      modes.map((accessMode, index) => ({
        tenantId: TENANT,
        projectId: PROJECTS[index] ?? PROJECTS[0],
        organisationId: ORG,
        partyType: accessMode === 'user' ? 'main_contractor' : 'domestic_subcontractor',
        accessMode,
      })),
    );
}

beforeEach(async () => {
  await postgres.adminPool.query('delete from participants');
  await postgres.adminPool.query(
    `update memberships set status = 'active', deleted_at = null;
     update users set deleted_at = null; update organisations set deleted_at = null`,
  );
});

afterAll(async () => {
  await database.onApplicationShutdown();
  await postgres.stop();
});

describe('DatabaseActiveMembership', () => {
  it('holds for a live membership of the organisation the caller acts for', async () => {
    expect(await membership.isActive(caller)).toBe(true);
  });

  it.each([
    ['another organisation', { ...caller, orgId: OTHER_ORG }],
    ['another tenant', { ...caller, tenantId: OTHER_TENANT }],
  ])('does not hold for %s', async (_case, other) => {
    expect(await membership.isActive(other)).toBe(false);
  });

  it.each([
    ['the membership is inactive', `update memberships set status = 'inactive'`],
    ['the membership is removed', 'update memberships set deleted_at = now()'],
    ['the user is removed', 'update users set deleted_at = now()'],
    ['the organisation is removed', 'update organisations set deleted_at = now()'],
  ])('does not hold when %s', async (_case, change) => {
    await postgres.adminPool.query(change);
    expect(await membership.isActive(caller)).toBe(false);
  });

  it('does not hold for an organisation that is only ever on record (L-061)', async () => {
    await appoint('record_only', 'record_only');
    expect(await membership.isActive(caller)).toBe(false);
  });

  it('holds when any appointment of the organisation has a login', async () => {
    await appoint('record_only', 'user');
    expect(await membership.isActive(caller)).toBe(true);
  });

  it('ignores a removed appointment', async () => {
    await appoint('record_only');
    await postgres.adminPool.query(`update participants set status = 'removed'`);
    expect(await membership.isActive(caller)).toBe(true);
  });
});
