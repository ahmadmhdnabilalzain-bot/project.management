/**
 * Idle-client error handling for integration-test database pools.
 *
 * A pooled connection that is still closing when the Postgres container stops
 * receives `57P01` (terminating connection due to administrator command). That
 * is the expected end of a test run, not a failure, but a bare `throw error`
 * pool handler turns it into an unhandled error and fails the whole run
 * although every test passed. `pg-pool` removes a client from its list before its
 * socket has closed, so awaiting `pool.end()` cannot rule the race out.
 *
 * The guard ignores 57P01 only after `beginContainerShutdown()` has been called
 * (first thing in a fixture's `stop()` or a test file's `afterAll`). Before that
 * every pool error is thrown, so a server that really disappears mid-test, or
 * any other error, still fails loudly.
 */
const ADMIN_SHUTDOWN = '57P01';

let shuttingDown = false;

/** Call first in teardown, before any pool is ended or container is stopped. */
export function beginContainerShutdown(): void {
  shuttingDown = true;
}

/** Pass to `createPool(..., onIdleClientError)` and `pool.on('error', ...)` in tests. */
export function onIdleClientError(error: Error): void {
  if (shuttingDown && (error as { code?: unknown }).code === ADMIN_SHUTDOWN) {
    return;
  }
  throw error;
}
