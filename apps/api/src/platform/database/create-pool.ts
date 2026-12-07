import pg from 'pg';

export interface PoolSettings {
  readonly url: string;
  readonly poolMax: number;
  readonly connectTimeoutMs: number;
  readonly statementTimeoutMs: number;
}

/**
 * Builds a pool with every wait bounded (Standards §4): connecting, running a
 * statement, and holding an idle client all have explicit timeouts.
 */
export function createPool(
  settings: PoolSettings,
  onIdleClientError: (error: Error) => void,
): pg.Pool {
  const pool = new pg.Pool({
    connectionString: settings.url,
    max: settings.poolMax,
    connectionTimeoutMillis: settings.connectTimeoutMs,
    statement_timeout: settings.statementTimeoutMs,
    // Client-side guard slightly above the server-side statement timeout.
    query_timeout: settings.statementTimeoutMs + 1_000,
    idleTimeoutMillis: 30_000,
    application_name: 'pm-api',
  });
  // An idle client can error (e.g. the server restarts). Without a listener Node would crash.
  pool.on('error', onIdleClientError);
  return pool;
}
