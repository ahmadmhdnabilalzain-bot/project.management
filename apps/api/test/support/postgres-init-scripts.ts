import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const INIT_DIRECTORY = fileURLToPath(
  new URL('../../../../infra/docker/postgres/init/', import.meta.url),
);

/**
 * Every script of `infra/docker/postgres/init`, as Testcontainers copy specs into the image's
 * init directory (Postgres runs them in file-name order, as superuser, once). Local dev, CI and
 * the integration tests therefore share one role model: `01-roles.sql` makes the base roles and
 * each later file adds the roles and schemas of one area (`02-grants.sql`: record grants).
 * Reading the directory means a new area's file reaches every harness without editing each one.
 */
export const POSTGRES_INIT_FILES: readonly { source: string; target: string }[] = readdirSync(
  INIT_DIRECTORY,
)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => ({
    source: `${INIT_DIRECTORY}${name}`,
    target: `/docker-entrypoint-initdb.d/${name}`,
  }));

/**
 * The statements of the init scripts that live inside one database (area schemas and their USAGE
 * grants). Roles are cluster-wide, so `startPostgres` puts only these into `template1` for later databases.
 */
export function perDatabaseStatements(): string[] {
  return POSTGRES_INIT_FILES.flatMap(({ source }) =>
    readFileSync(source, 'utf8')
      .split('\n')
      .filter((line) => /^(CREATE SCHEMA|GRANT USAGE ON SCHEMA pm_)/.test(line)),
  ).concat('GRANT USAGE ON SCHEMA public TO pm_grant_definer;');
}
