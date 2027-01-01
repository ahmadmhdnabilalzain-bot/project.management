import type pg from 'pg';

/**
 * Watches a test pool from the start and returns a function that closes it for good.
 *
 * `pool.end()` resolves once every client has been asked to end, not once its socket is closed. A
 * database stopped in between sends that connection FATAL 57P01, which fails the run as an uncaught
 * error. The returned function therefore also waits for each client to report that it has ended.
 */
export function closablePool(pool: pg.Pool): () => Promise<void> {
  const ended: Promise<void>[] = [];
  pool.on('connect', (client) => {
    ended.push(
      new Promise((resolve) => {
        client.once('end', () => {
          resolve();
        });
      }),
    );
  });
  return async () => {
    // A test may have ended the pool already; its sockets still have to close.
    if (!pool.ending) await pool.end();
    await Promise.all(ended);
  };
}
