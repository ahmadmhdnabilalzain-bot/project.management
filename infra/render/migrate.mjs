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
// In the production profile the URL must use verified TLS (sslmode=verify-full), the same rule
// as the API's (apps/api/src/config/transport-security.ts), with the same opt-out
// DATABASE_ALLOW_PLAINTEXT=true for a server inside the same private cluster.
//
// Output is one JSON object per line, like the API's own logs. Exit code 0 means
// every migration is applied; anything else makes Render abort the deploy and
// keep the previous version running.

import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

// The same names as DEPLOYMENT_PROFILES in apps/api/src/config/app-config.ts.
const PROFILES = ['local', 'demo', 'production'];
const MIGRATIONS_FOLDER = fileURLToPath(new URL('./drizzle', import.meta.url));
const EXPECTED_ROLE = 'pm_migrator';
const CONNECT_TIMEOUT_MS = 15_000;
// Bound the wait for a lock held by another session instead of hanging the deploy.
const LOCK_TIMEOUT_MS = 60_000;

// PostgreSQL error fields that name an object. `detail`, `hint` and `where` are left out on
// purpose: they can repeat row values.
const OBJECT_FIELDS = ['schema', 'table', 'column', 'constraint', 'dataType', 'routine'];
const MISSING_ROLE = /role "([^"]+)" does not exist/;

/** The deepest error in the `cause` chain: drizzle wraps the driver error that says why. */
function rootCause(error) {
  let current = error;
  const seen = new Set();
  while (current?.cause instanceof Error && !seen.has(current)) {
    seen.add(current);
    current = current.cause;
  }
  return current;
}

/** Removes connection URLs and the connection password from a string that will be logged. */
function scrub(text) {
  let clean = text.replace(/postgres(?:ql)?:\/\/\S+/gi, '[connection url]');
  try {
    const { password } = new URL(process.env.DATABASE_MIGRATION_URL ?? '');
    for (const secret of new Set([password, decodeURIComponent(password)])) {
      if (secret !== '') clean = clean.replaceAll(secret, '[password]');
    }
  } catch {
    // Not a URL, so there is no password to look for; main() reports the bad value.
  }
  return clean;
}

/** What the operator needs to see: the failed statement, why it failed, and on what. */
function describeFailure(error) {
  let cause = rootCause(error);
  // A failed connection to several addresses has an empty message and the reasons inside.
  if (cause instanceof AggregateError && cause.message === '' && cause.errors.length > 0) {
    cause = rootCause(cause.errors[0]);
  }
  const code = cause?.code;
  let reason = cause instanceof Error ? cause.message : String(cause);
  // Class 22 (data exception) messages can repeat a data value, in double quotes or after the
  // first colon. Quotes go first, from the first to the last one: a value may hold either mark.
  if (typeof code === 'string' && code.startsWith('22')) {
    reason = reason.replace(/"[\s\S]*"/, '[value]').split(':')[0];
  }
  const fields = { code, cause: scrub(reason) };
  if (cause !== error) fields.error = scrub(error.message);
  for (const name of OBJECT_FIELDS) {
    if (typeof cause?.[name] === 'string') fields[name] = cause[name];
  }
  const missingRole = MISSING_ROLE.exec(reason)?.[1];
  if (missingRole !== undefined) {
    fields.missingRole = missingRole;
    fields.hint =
      'Create the database roles before migrating: see "Roles" in the deployment runbook or the Helm chart README.';
  }
  return fields;
}

function log(level, message, fields = {}) {
  process.stdout.write(
    `${JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'migrate', message, ...fields })}\n`,
  );
}

/** An unset profile is production in the image, which bakes in NODE_ENV=production. */
function checkTransport(url) {
  const profile = process.env.DEPLOYMENT_PROFILE?.trim() || undefined;
  if (profile !== undefined && !PROFILES.includes(profile)) {
    throw new Error(`DEPLOYMENT_PROFILE must be one of ${PROFILES.join(', ')}.`);
  }
  const isProduction =
    profile === 'production' || (profile === undefined && process.env.NODE_ENV === 'production');
  if (!isProduction) return;
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('NODE_TLS_REJECT_UNAUTHORIZED must not be 0 in the production profile.');
  }
  const modes = url.searchParams.getAll('sslmode');
  const isVerified = modes.length === 1 && modes[0] === 'verify-full';
  if (!isVerified && process.env.DATABASE_ALLOW_PLAINTEXT !== 'true') {
    throw new Error(
      'DATABASE_MIGRATION_URL must use verified TLS in the production profile: add ' +
        'sslmode=verify-full to the URL. Only for a server inside the same private cluster, set ' +
        'DATABASE_ALLOW_PLAINTEXT=true instead.',
    );
  }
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

  checkTransport(parsed);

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
    // The one place a demo opts in to more than one tenant (L-059). No other profile does.
    if (process.env.DEPLOYMENT_PROFILE === 'demo') {
      await pool.query('update installation set multiple_tenants_allowed = true');
      log('info', 'Demo database accepts more than one tenant');
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  // Chosen fields only, never the error object: a driver error may carry connection details.
  log('error', 'Migration failed', describeFailure(error));
  process.exit(1);
});
