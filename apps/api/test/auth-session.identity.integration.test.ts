import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IdentityRepository } from '../src/modules/auth-session/repositories/identity.repository.js';
import type { Database } from '../src/platform/database/database.js';
import { definerViolations } from './support/definer-checks.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';

const ISSUER = 'https://idp.example.test/realms/pm';
const FUNCTIONS = [
  'identity_for_subject(text, text)',
  'identity_for_invitation(text, text, text, text)',
] as const;

let fixture: MigratedPostgres;
let database: Database;
let repository: IdentityRepository;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  repository = new IdentityRepository(database.client);
});

afterAll(async () => {
  await fixture.stop();
});

async function failureOf(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return (cause instanceof Error ? cause.message : String(error)).toLowerCase();
  }
  throw new Error('expected the statement to fail');
}

describe('the identity table is closed to the runtime role', () => {
  it.each([
    ['select', 'select * from identity'],
    ['insert', `insert into identity (issuer, subject) values ('x', 'y')`],
    ['update', `update identity set subject = 'z'`],
    ['delete', 'delete from identity'],
  ])('pm_app cannot %s directly', async (_verb, statement) => {
    expect(await failureOf(database.client.execute(sql.raw(statement)))).toContain(
      'permission denied',
    );
  });

  it('is owned by the migrator, and pm_identity can only read it and add to it', async () => {
    const owner = await fixture.adminPool.query<{ owner: string }>(
      `select pg_get_userbyid(relowner) as owner from pg_class where relname = 'identity' and relkind = 'r'`,
    );
    expect(owner.rows[0]?.owner).toBe('pm_migrator');
    const grants = await fixture.adminPool.query<{ privilege_type: string }>(
      `select privilege_type from information_schema.role_table_grants
        where grantee = 'pm_identity' and table_name = 'identity' order by privilege_type`,
    );
    // INSERT is granted on two columns only, so it shows in the column grants, not here.
    expect(grants.rows.map((r) => r.privilege_type)).toEqual(['SELECT']);
    const inserts = await fixture.adminPool.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
        where grantee = 'pm_identity' and table_name = 'identity' and privilege_type = 'INSERT'
        order by column_name`,
    );
    expect(inserts.rows.map((r) => r.column_name)).toEqual(['issuer', 'subject']);
    const appGrants = await fixture.adminPool.query(
      `select 1 from information_schema.role_table_grants where grantee = 'pm_app' and table_name = 'identity'`,
    );
    expect(appGrants.rowCount).toBe(0);
  });

  it('forces row-level security on it', async () => {
    const { rows } = await fixture.adminPool.query<{
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `select relrowsecurity, relforcerowsecurity from pg_class where relname = 'identity' and relkind = 'r'`,
    );
    expect(rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });
});

describe('pm_identity is a definer-only role (R10)', () => {
  it('cannot log in, cannot bypass row-level security, and owns no table', async () => {
    const role = await fixture.adminPool.query(
      `select rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole from pg_roles where rolname = 'pm_identity'`,
    );
    expect(role.rows[0]).toEqual({
      rolcanlogin: false,
      rolsuper: false,
      rolbypassrls: false,
      rolcreatedb: false,
      rolcreaterole: false,
    });
    const tables = await fixture.adminPool.query(
      `select 1 from pg_class c join pg_roles r on r.oid = c.relowner
        where r.rolname = 'pm_identity' and c.relkind in ('r', 'p')`,
    );
    expect(tables.rowCount).toBe(0);
  });

  it('keeps no CREATE privilege on the schema after the migration handed the functions over', async () => {
    const { rows } = await fixture.adminPool.query<{ can_create: boolean }>(
      `select has_schema_privilege('pm_identity', 'public', 'CREATE') as can_create`,
    );
    expect(rows[0]?.can_create).toBe(false);
  });
});

describe('definer functions keep their protections', () => {
  it.each(FUNCTIONS)(
    '%s is SECURITY DEFINER, pinned, owned by pm_identity and closed to PUBLIC',
    async (fn) => {
      expect(await definerViolations(fixture.adminPool, fn, 'pm_identity')).toEqual([]);
    },
  );

  it.each(FUNCTIONS)('%s is executable by pm_app and by no other role', async (fn) => {
    const { rows } = await fixture.adminPool.query<{ app: boolean; relay: boolean }>(
      `select has_function_privilege('pm_app', $1, 'execute') as app,
              has_function_privilege('pm_relay', $1, 'execute') as relay`,
      [fn],
    );
    expect(rows[0]).toEqual({ app: true, relay: false });
  });

  it.each(FUNCTIONS)('%s takes no tenant argument', (fn) => {
    expect(fn).not.toMatch(/tenant/);
  });

  describe('mutation checks: the checker notices each protection being removed', () => {
    /** Applies `ddl` inside a transaction, inspects the function, and always rolls back. */
    async function violationsAfter(fn: string, ddl: string): Promise<string[]> {
      const client = await fixture.adminPool.connect();
      try {
        await client.query('begin');
        await client.query(ddl);
        return await definerViolations(client, fn, 'pm_identity');
      } finally {
        await client.query('rollback');
        client.release();
      }
    }

    it.each(FUNCTIONS)('flags %s when it loses SECURITY DEFINER', async (fn) => {
      expect(await violationsAfter(fn, `alter function ${fn} security invoker`)).toContain(
        'not-security-definer',
      );
    });
    it.each(FUNCTIONS)('flags %s when its search_path is no longer pinned', async (fn) => {
      expect(await violationsAfter(fn, `alter function ${fn} reset search_path`)).toContain(
        'search-path-not-pinned',
      );
    });
    it.each(FUNCTIONS)('flags %s when PUBLIC may execute it', async (fn) => {
      expect(await violationsAfter(fn, `grant execute on function ${fn} to public`)).toContain(
        'public-can-execute',
      );
    });
    it.each(FUNCTIONS)('flags %s when another role owns it', async (fn) => {
      expect(await violationsAfter(fn, `alter function ${fn} owner to pm_migrator`)).toContain(
        'wrong-owner',
      );
    });
  });
});

/** Identity rows are created by a later slice (invitation acceptance); the tests seed them as the superuser. */
async function seedIdentity(issuer: string, subject: string): Promise<string> {
  const { rows } = await fixture.adminPool.query<{ identity_id: string }>(
    'insert into identity (issuer, subject) values ($1, $2) returning identity_id',
    [issuer, subject],
  );
  return rows[0]?.identity_id ?? '';
}

describe('identity_for_subject', () => {
  it('returns null for a person who never signed in', async () => {
    expect(await repository.findIdentityId(ISSUER, `nobody-${randomUUID()}`)).toBeNull();
  });

  it('returns the identity id for a known issuer and subject, and only for that pair', async () => {
    const subject = `sub-${randomUUID()}`;
    const id = await seedIdentity(ISSUER, subject);

    expect(await repository.findIdentityId(ISSUER, subject)).toBe(id);
    expect(
      await repository.findIdentityId('https://other.example.test/realms/x', subject),
    ).toBeNull();
    expect(await repository.findIdentityId(ISSUER, `${subject}-2`)).toBeNull();
  });

  it('never matches by anything but issuer and subject (an email-shaped subject is just a string)', async () => {
    const subject = `a${randomUUID().slice(0, 6)}@example.test`;
    const id = await seedIdentity(ISSUER, subject);
    expect(await repository.findIdentityId(ISSUER, subject.toUpperCase())).not.toBe(id);
  });

  it('cannot be used to create an identity: pm_app has no function that inserts one', async () => {
    const exists = await fixture.adminPool.query(
      `select 1 from pg_proc where proname = 'ensure_identity'`,
    );
    expect(exists.rowCount).toBe(0);
    expect(
      await failureOf(
        database.client.execute(
          sql.raw(`insert into identity (issuer, subject) values ('x', 'y')`),
        ),
      ),
    ).toContain('permission denied');
  });

  it('enforces one identity per issuer and subject at the table', async () => {
    const subject = `sub-${randomUUID()}`;
    await seedIdentity(ISSUER, subject);
    await expect(seedIdentity(ISSUER, subject)).rejects.toThrow(/identity_issuer_subject_uq/);
  });

  it.each([
    ['a blank issuer', '', 'x'],
    ['a blank subject', ISSUER, ''],
    ['an oversize subject', ISSUER, 'x'.repeat(513)],
  ])('keeps the length checks at the table: refuses %s', async (_label, issuer, subject) => {
    await expect(seedIdentity(issuer, subject)).rejects.toThrow(/identity_(issuer|subject)_length/);
  });
});

describe('row-level security fitness', () => {
  it('lists no violation across the whole migrated schema, including identity and session_key', async () => {
    expect(await findRlsViolations(fixture.adminPool, REVIEWED_RLS_OPTIONS)).toEqual([]);
  });
});
