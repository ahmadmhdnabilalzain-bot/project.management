import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertSingleTenantInstallation } from '../src/platform/installation/index.js';
import { allowMultipleTenants } from './support/apply-migrations.js';
import { LOGIN_ROLES, NO_LOGIN_ROLES } from './support/database-roles.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { installationDriver, installationMigration, REFUSED } from './support/installation.js';
import { settlesWithin } from './support/races.js';

/** One installation, one tenant (L-059): the database refuses a second tenant by itself. */

/** Every role but the schema owner: the logins of running processes and the NOLOGIN roles. */
const RUNTIME_AND_NOLOGIN_ROLES = [...LOGIN_ROLES, ...NO_LOGIN_ROLES].filter(
  (role) => role !== 'pm_migrator',
);

/** It owns the operator's first-administrator function, so it may add the one tenant and no more. */
const PROVISIONER = 'pm_provisioning_definer';

let postgres: PostgresFixture;
const { addTenant, addTwoTenants, tenantCount, reset, rolledBack } = installationDriver(
  () => postgres.adminPool,
);

beforeAll(async () => {
  postgres = await startPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

beforeEach(reset);

describe('the database', () => {
  it('takes the first tenant and refuses a second one', async () => {
    await addTenant('A');

    await expect(addTenant('B')).rejects.toMatchObject({ constraint: REFUSED });
    expect(await tenantCount()).toBe(1);
  });

  it('refuses two tenants in one statement', async () => {
    await expect(
      postgres.adminPool.query("insert into tenants (name) values ('A'), ('B')"),
    ).rejects.toMatchObject({ constraint: REFUSED });
    expect(await tenantCount()).toBe(0);
  });

  it('takes a new tenant once the only one is gone', async () => {
    await addTenant('A');
    await postgres.adminPool.query('delete from tenants');

    await expect(addTenant('B')).resolves.toBeDefined();
  });

  it('takes a second tenant only where the setting row says so', async () => {
    await allowMultipleTenants(postgres.adminPool);
    await addTenant('A');

    await expect(addTenant('B')).resolves.toBeDefined();
  });

  it('refuses every tenant when the setting row is missing', async () => {
    await rolledBack(async (client) => {
      await client.query('delete from installation');

      await expect(addTenant('A', client)).rejects.toMatchObject({ constraint: REFUSED });
    });
  });

  it('is the trigger that refuses: without it a second tenant gets in', async () => {
    await rolledBack(async (client) => {
      await client.query('drop trigger tenants_single_installation on tenants');
      await addTenant('A', client);

      await expect(addTenant('B', client)).resolves.toBeDefined();
    });
  });

  it.each([
    ['read committed', { constraint: REFUSED }],
    ['repeatable read', { code: '40001' }],
    ['serializable', { code: '40001' }],
  ])('lets one of two simultaneous creations through (%s)', async (isolation, refusal) => {
    const first = await postgres.adminPool.connect();
    const second = await postgres.adminPool.connect();
    try {
      await first.query(`begin isolation level ${isolation}`);
      await second.query(`begin isolation level ${isolation}`);
      // Both have their snapshot before either writes: the worst case for a count.
      await first.query('select count(*) from tenants');
      await second.query('select count(*) from tenants');
      await addTenant('A', first);
      const attempt = addTenant('B', second);
      const outcome = expect(attempt).rejects.toMatchObject(refusal);
      expect(await settlesWithin(attempt, 500)).toBe('blocked');
      await first.query('commit');
      await outcome;
    } finally {
      await second.query('rollback');
      first.release();
      second.release();
    }
    expect(await tenantCount()).toBe(1);
  });
});

describe('the database, by any other way in', () => {
  const copyTwo = `copy tenants (name) from program 'printf "A\\nB\\n"'`;
  const rekey = 'update tenants set id = gen_random_uuid()';

  it('refuses two tenants copied into an empty table', async () => {
    await expect(postgres.adminPool.query(copyTwo)).rejects.toMatchObject({ constraint: REFUSED });
    expect(await tenantCount()).toBe(0);
  });

  it('lets the only tenant change its key', async () => {
    await addTenant('A');

    await expect(postgres.adminPool.query(rekey)).resolves.toMatchObject({ rowCount: 1 });
  });

  it('refuses a key change while the database holds two tenants', async () => {
    await addTwoTenants();

    await expect(postgres.adminPool.query(rekey)).rejects.toMatchObject({ constraint: REFUSED });
  });

  it('counts for an inserter that row-level security lets see no tenant', async () => {
    await addTenant('A');

    await rolledBack(async (client) => {
      await client.query('create role probe_inserter nologin');
      await client.query('grant insert on tenants to probe_inserter');
      await client.query(
        'create policy probe_insert on tenants for insert to probe_inserter with check (true)',
      );
      await client.query('set local role probe_inserter');

      await expect(addTenant('B', client)).rejects.toMatchObject({ constraint: REFUSED });
    });
  });

  it('refuses the schema owner too', async () => {
    await addTenant('A');

    await rolledBack(async (client) => {
      await client.query(
        'create policy probe_insert on tenants for insert to pm_migrator with check (true)',
      );
      await client.query('set local role pm_migrator');

      await expect(addTenant('B', client)).rejects.toMatchObject({ constraint: REFUSED });
    });
  });
});

describe('who can create, rename or remove a tenant', () => {
  // The logins of running processes, and the roles that cannot log in at all.
  it.each(RUNTIME_AND_NOLOGIN_ROLES.filter((role) => role !== PROVISIONER))(
    'not %s, so the guard cannot be used to stop an installation',
    async (role) => {
      for (const statement of [
        "insert into tenants (name) values ('intruder')",
        "update tenants set name = 'intruder'",
        'update tenants set id = gen_random_uuid()',
        'delete from tenants',
      ]) {
        await rolledBack(async (client) => {
          await client.query(`set local role ${role}`);

          // The message, not only the code: a row-level security refusal is 42501 too.
          await expect(client.query(statement), statement).rejects.toMatchObject({
            code: '42501',
            message: expect.stringContaining('permission denied') as unknown,
          });
        });
      }
    },
  );
});

describe('who can opt a database in', () => {
  it.each(RUNTIME_AND_NOLOGIN_ROLES)('not %s', async (role) => {
    await rolledBack(async (client) => {
      await client.query(`set local role ${role}`);

      await expect(
        client.query('update installation set multiple_tenants_allowed = true'),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });

  it('the definer role reads the tenant key and no name', async () => {
    await rolledBack(async (client) => {
      await client.query('set local role pm_installation_definer');
      await client.query('select id from tenants');

      await expect(client.query('select name from tenants')).rejects.toMatchObject({
        code: '42501',
      });
    });
  });
});

describe('migrating a database that already holds two tenants', () => {
  const UNDO = [
    'drop trigger tenants_single_installation on tenants',
    'drop function installation_refuse_second_tenant(), installation_tenant_state(), installation_allows_many_tenants()',
    'drop policy installation_count on tenants',
    'revoke select (id) on tenants from pm_installation_definer',
    'drop table installation',
  ];

  it('stops with a message the operator can act on', async () => {
    await rolledBack(async (client) => {
      for (const statement of UNDO) await client.query(statement);
      await client.query("insert into tenants (name) values ('A'), ('B')");
      await client.query('set local role pm_migrator');

      const migrating = (async () => {
        for (const statement of installationMigration()) await client.query(statement);
      })();

      await expect(migrating).rejects.toMatchObject({
        constraint: REFUSED,
        message: expect.stringContaining('Keep one tenant per database') as unknown,
      });
    });
  });
});

describe('what the runtime logins can learn', () => {
  const asRole = async (role: 'pm_app' | 'pm_relay', sql: string): Promise<unknown[]> => {
    const client = await postgres.adminPool.connect();
    try {
      await client.query(`set role ${role}`);
      return (await client.query<Record<string, unknown>>(sql)).rows;
    } finally {
      await client.query('reset role');
      client.release();
    }
  };

  it.each(['pm_app', 'pm_relay'] as const)(
    '%s gets "none", "one" or "many" and nothing else',
    async (role) => {
      const state = () => asRole(role, 'select installation_tenant_state() as state');

      expect(await state()).toEqual([{ state: 'none' }]);
      await addTenant('A');
      expect(await state()).toEqual([{ state: 'one' }]);
      await allowMultipleTenants(postgres.adminPool);
      await addTenant('B');
      expect(await state()).toEqual([{ state: 'many' }]);
    },
  );

  it.each(['pm_app', 'pm_relay'] as const)('%s cannot read or change the setting', async (role) => {
    await expect(asRole(role, 'select * from installation')).rejects.toMatchObject({
      code: '42501',
    });
    await expect(
      asRole(role, 'update installation set multiple_tenants_allowed = true'),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('needs the count policy: without it the functions see no tenant', async () => {
    await addTwoTenants();

    await rolledBack(async (client) => {
      await client.query('drop policy installation_count on tenants');
      const { rows } = await client.query('select installation_tenant_state() as state');

      expect(rows).toEqual([{ state: 'none' }]);
    });
  });
});

describe('the operator message', () => {
  it('names no tenant and gives no id', async () => {
    await addTwoTenants();

    const refusal = await assertSingleTenantInstallation(postgres.adminPool).then(
      () => '',
      (error: unknown) => String(error),
    );

    expect(refusal).toContain('more than one tenant');
    const { rows } = await postgres.adminPool.query<{ id: string }>('select id from tenants');
    for (const { id } of rows) {
      expect(refusal).not.toContain(id);
    }
  });
});

// No login and no process can become it: only the operator's function runs as this role.
describe('what the provisioning role can do to a tenant', () => {
  const insert = 'insert into tenants (id, name) values ($1, $2)';
  const id = '1d000000-0000-4000-8000-000000000001';

  it.each([
    "update tenants set name = 'intruder'",
    'update tenants set id = gen_random_uuid()',
    'delete from tenants',
  ])('never: %s', async (statement) => {
    await rolledBack(async (client) => {
      await client.query(`set local role ${PROVISIONER}`);

      await expect(client.query(statement)).rejects.toMatchObject({
        code: '42501',
        message: expect.stringContaining('permission denied') as unknown,
      });
    });
  });

  it('adds no tenant it has not bound', async () => {
    await rolledBack(async (client) => {
      await client.query(`set local role ${PROVISIONER}`);

      await expect(client.query(insert, [id, 'unbound'])).rejects.toMatchObject({ code: '42501' });
    });
  });

  it('adds no second tenant', async () => {
    await addTenant('A');
    await rolledBack(async (client) => {
      await client.query(`set local role ${PROVISIONER}`);
      await client.query("select set_config('app.tenant_id', $1, true)", [id]);

      await expect(client.query(insert, [id, 'second'])).rejects.toMatchObject({
        constraint: REFUSED,
      });
    });
  });
});
