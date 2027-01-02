import type pg from 'pg';

const POLL_MS = 20;
const TIMEOUT_MS = 10_000;

/**
 * Resolves once PostgreSQL shows `sessions` of this database waiting on a lock: the proof that
 * `pending` is blocked, not merely slow. Fails, saying what `pending` answered, if it finishes
 * first. `pool` must see other sessions' wait events (the admin pool) and have a connection to
 * spare: it cannot watch while it waits for one.
 */
export async function waitForLockWait(
  pool: pg.Pool,
  pending: Promise<unknown>,
  { timeoutMs = TIMEOUT_MS, sessions = 1 } = {},
): Promise<void> {
  let outcome: string | undefined;
  void pending.then(
    (value) => {
      outcome = `it answered ${JSON.stringify(value)}`;
    },
    (error: unknown) => {
      // The cause holds the server's message behind a query builder's error.
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : '';
      outcome = `it failed with ${String(error)} ${String(cause)}`;
    },
  );
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { rows } = await pool.query(
      `select 1 from pg_stat_activity
        where datname = current_database() and backend_type = 'client backend'
          and wait_event_type = 'Lock'`,
    );
    if (outcome !== undefined) {
      throw new Error(`Expected a lock wait, but the work had finished: ${outcome}`);
    }
    if (rows.length >= sessions) return;
    if (Date.now() > deadline) {
      throw new Error(`No session waited on a lock within ${String(timeoutMs)} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
