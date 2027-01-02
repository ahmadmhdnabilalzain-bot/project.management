/**
 * Makes a race between two writers happen the same way every time: one transaction is held open on
 * a database connection of the test's own, the other writer is started, and the test learns
 * whether it had to wait before the first one commits.
 */
import type pg from 'pg';

const POLL_MS = 20;

export async function whileHeld<T>(
  pool: pg.Pool,
  first: (holder: pg.PoolClient) => Promise<unknown>,
  second: () => Promise<T>,
  beforeCommit?: (holder: pg.PoolClient) => Promise<unknown>,
): Promise<{ waited: boolean; second: Promise<T> }> {
  const holder = await pool.connect();
  try {
    await holder.query('begin');
    await first(holder);
    const { rows } = await holder.query<{ pid: number }>('select pg_backend_pid() as pid');
    // A property, not a variable: the compiler would take a variable for never changed.
    const race = { settled: false };
    const pending = second();
    // The caller reads the outcome; this only notes that there is one.
    const done = () => {
      race.settled = true;
    };
    pending.then(done, done);
    let waited = false;
    while (!race.settled && !waited) {
      const blocked = await pool.query(
        'select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))',
        [rows[0]?.pid],
      );
      waited = blocked.rows.length > 0;
      if (!waited) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    await beforeCommit?.(holder);
    await holder.query('commit');
    return { waited, second: pending };
  } catch (error) {
    await holder.query('rollback');
    throw error;
  } finally {
    holder.release();
  }
}
