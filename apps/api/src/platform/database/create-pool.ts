import pg from 'pg';

export interface PoolSettings {
  readonly url: string;
  readonly poolMax: number;
  readonly connectTimeoutMs: number;
  readonly statementTimeoutMs: number;
}

/**
 * Reports errors of checked-out connections. `pg` removes its own listener while a connection is
 * checked out, so one the server closes between two queries of a transaction would otherwise
 * raise an unhandled 'error' event and end the process. Idle ones stay with `pool.on('error')`.
 */
function reportCheckedOutErrors(pool: pg.Pool, report: (error: Error) => void): void {
  const checkedOut = new WeakSet<pg.PoolClient>();
  pool.on('connect', (client) => {
    client.on('error', (error) => {
      if (checkedOut.has(client)) {
        report(error);
      }
    });
  });
  pool.on('acquire', (client) => checkedOut.add(client));
  pool.on('release', (_error, client) => checkedOut.delete(client));
}

/**
 * Builds a pool with every wait bounded (Standards §4): connecting, running a
 * statement (client side; the server side is `withTenant`), and holding an idle
 * client all have explicit timeouts.
 */
export function createPool(settings: PoolSettings, onClientError: (error: Error) => void): pg.Pool {
  const pool = new pg.Pool({
    connectionString: settings.url,
    max: settings.poolMax,
    connectionTimeoutMillis: settings.connectTimeoutMs,
    // No `statement_timeout` startup parameter: PgBouncer in transaction mode (Neon's pooled
    // endpoint) rejects it. The server-side bound is set per transaction by `withTenant` and
    // per role in infra/neon/01-app-roles.sql. This client-side guard sits slightly above it.
    query_timeout: settings.statementTimeoutMs + 1_000,
    idleTimeoutMillis: 30_000,
    application_name: 'pm-api',
  });
  // An idle client can error (e.g. the server restarts). Without a listener Node would crash.
  pool.on('error', onClientError);
  reportCheckedOutErrors(pool, onClientError);
  return pool;
}
