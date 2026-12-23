import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyUnit,
  type MigrationServer,
  migrationUnit,
  startMigrationServer,
} from './support/migration-stepping.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'a1000000-0000-4000-8000-000000000000';
const EARLIER = 'e1000000-0000-4000-8000-000000000000';
const LATER = 'e2000000-0000-4000-8000-000000000000';

let server: MigrationServer;

beforeAll(async () => {
  server = await startMigrationServer();
});

afterAll(async () => {
  await server.stop();
});

describe('the invitation migration over rows that are there already', () => {
  it('revokes all but the newest unused invitation of a user', async () => {
    const unit = migrationUnit('P-INVITE');
    const { owner, superuser } = await server.database('invite_upgrade', unit.stopBefore);
    await superuser.query(`insert into tenants (id, name) values ($1, 'Tenant')`, [TENANT]);
    await superuser.query(
      `insert into users (id, tenant_id, display_name) values ($1, $2, 'Twice invited')`,
      [USER, TENANT],
    );
    await superuser.query(
      `insert into user_invitations (id, tenant_id, user_id, token_hash, created_at, expires_at)
       values ($1, $3, $4, repeat('a', 64), now() - interval '2 days', now() + interval '5 days'),
              ($2, $3, $4, repeat('b', 64), now() - interval '1 day', now() + interval '6 days')`,
      [EARLIER, LATER, TENANT, USER],
    );

    await applyUnit(owner, unit);

    const { rows } = await superuser.query<{ id: string; revoked: boolean }>(
      'select id, revoked_at is not null as revoked from user_invitations order by created_at',
    );
    expect(rows).toEqual([
      { id: EARLIER, revoked: true },
      { id: LATER, revoked: false },
    ]);
    const forced = await superuser.query<{ relforcerowsecurity: boolean }>(
      `select relforcerowsecurity from pg_class where oid = 'user_invitations'::regclass`,
    );
    expect(forced.rows).toEqual([{ relforcerowsecurity: true }]);
  });
});
