/**
 * P-COROLE: memberships that ended before this release give up the roles they still hold, although
 * the schema owner has no policy on the tables it reads and writes.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { databaseUpTo, type PartlyMigrated } from './support/migrate-up-to.js';

/** Left to the system's clean-up of its temporary folder. */
const SCRATCH = mkdtempSync(join(tmpdir(), 'ended-roles-'));
const LAST_MIGRATION_BEFORE = 108;

let server: PostgresFixture;

beforeAll(async () => {
  server = await startPostgres();
});

afterAll(async () => {
  await server.stop();
});

/** One tenant as an older release left it, and what each membership holds after the upgrade. */
async function upgraded(name: string, members: Record<string, { ended: boolean; role: string }>) {
  const upgrade: PartlyMigrated = await databaseUpTo(server, SCRATCH, name, LAST_MIGRATION_BEFORE);
  const run = (text: string, values: unknown[]) => upgrade.admin.query(text, values);
  const [tenant, company] = [randomUUID(), randomUUID()];
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [tenant]);
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types, tenant_owned)
     values ($1, $2, 'Host', '{developer}', true)`,
    [company, tenant],
  );
  const ids = new Map<string, string>();
  for (const [key, { ended, role }] of Object.entries(members)) {
    const [user, membership] = [randomUUID(), randomUUID()];
    await run(`insert into users (id, tenant_id, display_name) values ($1, $2, $3)`, [
      user,
      tenant,
      key,
    ]);
    await run(
      `insert into memberships (id, tenant_id, user_id, organisation_id) values ($1, $2, $3, $4)`,
      [membership, tenant, user, company],
    );
    await run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       values ($1, $2, $3)`,
      [tenant, membership, role],
    );
    if (ended) {
      // An older release ended a membership and left its role behind.
      await run(`update memberships set status = 'inactive', deleted_at = now() where id = $1`, [
        membership,
      ]);
    }
    ids.set(key, membership);
  }

  await upgrade.finish();

  const { rows } = await upgrade.admin.query<{ membership_id: string }>(
    'select membership_id from organisation_member_roles',
  );
  const holding = new Set(rows.map((row) => row.membership_id));
  const forced = await upgrade.admin.query<{ n: number }>(
    `select count(*)::int as n from pg_class
      where relname in ('memberships', 'organisation_member_roles') and relforcerowsecurity`,
  );
  await upgrade.close();
  return {
    keptBy: [...ids].filter(([, id]) => holding.has(id)).map(([key]) => key),
    forcedTables: forced.rows[0]?.n,
  };
}

describe('the roles of memberships that had ended', () => {
  it('are taken away, and those of live memberships stay', async () => {
    const result = await upgraded('ended_roles', {
      live: { ended: false, role: 'organisation_admin' },
      liveHost: { ended: false, role: 'tenant_admin' },
      left: { ended: true, role: 'organisation_admin' },
      leftAuditor: { ended: true, role: 'read_only_auditor' },
      leftHost: { ended: true, role: 'tenant_admin' },
    });

    expect(result).toEqual({ keptBy: ['live', 'liveHost'], forcedTables: 2 });
  }, 120_000);

  it('keep the one trace that an installation has had an administrator', async () => {
    const result = await upgraded('only_admin_left', {
      leftHost: { ended: true, role: 'tenant_admin' },
      leftCompany: { ended: true, role: 'organisation_admin' },
    });

    expect(result.keptBy).toEqual(['leftHost']);
  }, 120_000);

  it('keep that trace beside a live administrator of the company', async () => {
    const result = await upgraded('beside_company_admin', {
      live: { ended: false, role: 'organisation_admin' },
      leftHost: { ended: true, role: 'tenant_admin' },
    });

    expect(result.keptBy).toEqual(['live', 'leftHost']);
  }, 120_000);
});
