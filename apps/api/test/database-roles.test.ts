import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createdRoles, referencedRoles, roleDrift } from './support/database-roles.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const MIGRATIONS = join(REPO, 'apps/api/drizzle');
const DRAFTS = join(MIGRATIONS, 'drafts');
const LOCAL_INIT = join(REPO, 'infra/docker/postgres/init');
const NEON_SCRIPT = join(REPO, 'infra/neon/01-app-roles.sql');
const RUNNER = join(REPO, 'infra/render/migrate.mjs');

function sqlIn(directory: string): string {
  return readdirSync(directory)
    .filter((file) => file.endsWith('.sql'))
    .map((file) => readFileSync(join(directory, file), 'utf8'))
    .join('\n;\n');
}

const migrationSql = `${sqlIn(MIGRATIONS)}\n;\n${sqlIn(DRAFTS)}`;
const localSql = sqlIn(LOCAL_INIT);
const neonSql = readFileSync(NEON_SCRIPT, 'utf8');
/** No migration names the role that runs them; the runner does. */
const runnerRole = /EXPECTED_ROLE = '([a-z_]+)'/.exec(readFileSync(RUNNER, 'utf8'))?.[1] ?? '';

function drift(overrides: { migrations?: string; local?: string; neon?: string } = {}): string[] {
  return roleDrift({
    'migrations and drafts': referencedRoles(overrides.migrations ?? migrationSql).add(runnerRole),
    'local init scripts': createdRoles(overrides.local ?? localSql),
    'Neon script': createdRoles(overrides.neon ?? neonSql),
  });
}

describe('database roles', () => {
  it('are the same in the migrations, the local init scripts and the Neon script', () => {
    expect(drift()).toEqual([]);
  });

  it('are all covered by the closing privilege check of the Neon script', () => {
    const check = neonSql.slice(neonSql.indexOf('DO $check$'));
    const lists = [...check.matchAll(/rolname IN \(([^)]*)\)/g)].map(
      (match) =>
        new Set([...(match[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((name) => name[1] ?? '')),
    );
    expect(lists.length).toBeGreaterThan(0);
    lists.forEach((list, index) => {
      expect(roleDrift({ [`privilege check ${String(index)}`]: list })).toEqual([]);
    });
  });

  it.each([
    ['local init scripts', 'local' as const, localSql],
    ['Neon script', 'neon' as const, neonSql],
  ])('reports a role removed from the %s', (source, key, sql) => {
    const without = sql.replace(/CREATE ROLE pm_relay\b/g, 'SELECT 1');
    expect(drift({ [key]: without })).toContain(`${source} lacks pm_relay`);
  });

  it.each([
    'CREATE POLICY p ON t FOR SELECT TO "pm_unknown" USING (true)',
    'ALTER POLICY p ON t TO pm_app, pm_unknown USING (true)',
    'GRANT SELECT ("a", "b") ON "t" TO "pm_app", "pm_unknown"',
    'REVOKE ALL ON FUNCTION f(uuid) FROM PUBLIC, pm_unknown',
    'GRANT pm_unknown TO CURRENT_USER',
    'SET LOCAL ROLE pm_unknown',
    'ALTER FUNCTION f(uuid) OWNER TO pm_unknown',
    'CREATE SCHEMA s AUTHORIZATION pm_unknown',
    'ALTER DEFAULT PRIVILEGES FOR ROLE pm_unknown REVOKE ALL ON TABLES FROM PUBLIC',
    'REASSIGN OWNED BY pm_unknown TO pm_app',
    "SELECT $$it's$$; GRANT SELECT ON t TO pm_unknown; SELECT 'x'",
    'SELECT $q$ -- $q$; GRANT SELECT ON t TO pm_unknown',
    'SELECT $$/*$$; GRANT SELECT ON t TO pm_unknown; SELECT $$*/$$',
    "/* outer /* inner */ it's */ GRANT SELECT ON t TO pm_unknown; SELECT 'x'",
    "DO $do$ BEGIN -- it's\n GRANT SELECT ON t TO pm_unknown; END $do$",
    'REASSIGN OWNED BY pm_app TO pm_unknown',
    'ALTER ROLE pm_unknown SET statement_timeout = 0',
    'CREATE ROLE pm_app IN ROLE pm_unknown',
    "SELECT '--'; GRANT SELECT ON t TO pm_unknown",
    "SELECT '/*'; GRANT SELECT ON t TO pm_unknown; SELECT '*/'",
    "SELECT 1 AS \"it's\"; GRANT SELECT ON t TO pm_unknown; SELECT 'x'",
    "SELECT E'a\\'b'; GRANT SELECT ON t TO pm_unknown; SELECT 'x'",
    "-- it's a note\nGRANT SELECT ON t TO pm_unknown; SELECT 'x'",
  ])('reports an unknown role named by: %s', (statement) => {
    expect(drift({ migrations: `${migrationSql}\n;\n${statement};` })).toEqual([
      'migrations and drafts names pm_unknown, which is not in REQUIRED_ROLES',
    ]);
  });

  it('keeps a role created after a string that contains a comment marker', () => {
    expect([...createdRoles("SELECT '/*'; CREATE ROLE pm_app; SELECT '*/';")]).toEqual(['pm_app']);
  });

  it('does not read comments, messages or renames as role names', () => {
    const sql = `
      -- GRANT ALL ON t TO pm_comment;
      ALTER TABLE t RENAME TO t2;
      ALTER POLICY old_name ON t RENAME TO new_name;
      SET LOCAL ROLE NONE;
      RAISE EXCEPTION 'grant this to someone' USING HINT = 'owner to nobody';
      GRANT SELECT ON t TO PUBLIC;`;
    expect([...referencedRoles(sql)]).toEqual([]);
  });
});
