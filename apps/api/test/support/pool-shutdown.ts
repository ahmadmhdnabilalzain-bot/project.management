/**
 * Shutdown guard for the pools a Testcontainers harness opens.
 *
 * `pool.end()` resolves once every client has been asked to end, not once the
 * sockets are closed. A harness that stops the container straight after can
 * meet a connection that is still closing, and Postgres sends that connection
 * FATAL 57P01 ("terminating connection due to administrator command"). The
 * idle-client listener used to rethrow it, which Vitest reports as an
 * uncaught exception and fails the whole run although every test passed.
 *
 * The guard ignores exactly that error, and only after the harness has begun
 * to stop. Any other idle-client error, or a 57P01 while tests are running,
 * still fails loudly.
 */
import type pg from 'pg';

/** SQLSTATE Postgres sends to every backend on a fast shutdown. */
export const ADMIN_SHUTDOWN_SQLSTATE = '57P01';

export interface PoolShutdownGuard {
  /** Pass to `createPool` as its idle-client error handler. */
  readonly onIdleClientError: (error: Error) => void;
  /** Adds the same handler to a plain `pg.Pool` (admin and owner pools). */
  watch(pool: pg.Pool): pg.Pool;
  /** Call first thing in the harness's `stop()`. */
  beginShutdown(): void;
}

const isAdminShutdown = (error: Error): boolean =>
  (error as Error & { code?: unknown }).code === ADMIN_SHUTDOWN_SQLSTATE;

export function createPoolShutdownGuard(): PoolShutdownGuard {
  let stopping = false;
  const onIdleClientError = (error: Error): void => {
    if (stopping && isAdminShutdown(error)) {
      return;
    }
    throw error;
  };
  return {
    onIdleClientError,
    watch(pool) {
      pool.on('error', onIdleClientError);
      return pool;
    },
    beginShutdown() {
      stopping = true;
    },
  };
}
