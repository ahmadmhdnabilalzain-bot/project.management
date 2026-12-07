// Applies the forward-only SQL migrations in ./drizzle. Baked into the API image
// as /app/migrate.mjs and run by Render as the service's pre-deploy command:
//
//   node migrate.mjs
//
// Why a script and not `drizzle-kit migrate`: drizzle-kit is a dev dependency and
// the production image carries none. This uses the same migrator and the same
// journal table that drizzle-kit does (`drizzle.__drizzle_migrations`), through
// `drizzle-orm` and `pg`, which are runtime dependencies.
//
// Connection: DATABASE_MIGRATION_URL must be the DIRECT (non-pooled) Neon URL of the
// schema-owner role `pm_migrator`. Migrations take locks and may use session state,
// which PgBouncer transaction pooling does not support. The URL is never logged.
//
// Output is one JSON object per line, like the API's own logs. Exit code 0 means
// every migration is applied; anything else makes Render abort the deploy and
// keep the previous version running.

import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const MIGRATIONS_FOLDER = fileURLToPath(new URL('./drizzle', import.meta.url));
const EXPECTED_ROLE = 'pm_migrator';
const CONNECT_TIMEOUT_MS = 15_000;
// Bound the wait for a lock held by another session instead of hanging the deploy.
const LOCK_TIMEOUT_MS = 60_000;

function log(level, message, fields = {}) {
  process.stdout.write(
    `${JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'migrate', message, ...fields })}\n`,
  );
}

async function main() {
  const url = process.env.DATABASE_MIGRATION_URL;
  if (url === undefined || url.trim() === '') {
    throw new Error('DATABASE_MIGRATION_URL is required (direct URL of the pm_migrator role).');
  }
  const parsed = new URL(url);
  if (parsed.hostname.includes('-pooler')) {
    throw new Error(
      'DATABASE_MIGRATION_URL points at a pooled (PgBouncer) endpoint; use the direct URL.',
    );
  }

  // One connection: migrations run sequentially in a single session.
  const pool = new pg.Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    lock_timeout: LOCK_TIMEOUT_MS,
    application_name: 'pm-migrate',
  });
  try {
    const { rows } = await pool.query('select current_user as role, current_database() as db');
    // Schema changes must run as the schema owner and nothing else. A pooled or runtime
    // URL pasted here by mistake fails closed instead of migrating as the wrong role.
    if (rows[0].role !== EXPECTED_ROLE) {
      throw new Error(
        `Connected as role ${JSON.stringify(rows[0].role)}; migrations must run as ${EXPECTED_ROLE}.`,
      );
    }
    log('info', 'Applying migrations', { role: rows[0].role, database: rows[0].db });
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER });
    log('info', 'Migrations are up to date');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  // Message and SQLSTATE only: a driver error may carry connection details.
  log('error', 'Migration failed', {
    error: error instanceof Error ? error.message : String(error),
    code: typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined,
  });
  process.exit(1);
});
