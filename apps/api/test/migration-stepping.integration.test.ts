/**
 * The migration server closes every pool it handed out before it stops Postgres. A pool left
 * open loses its connections with the container, which fails the run as an uncaught error.
 */
import { describe, expect, it } from 'vitest';
import { startMigrationServer } from './support/migration-stepping.js';

describe('stopping the migration server', () => {
  it('closes the pools of its databases, also one that a test already closed', async () => {
    const server = await startMigrationServer();
    const kept = await server.database('kept_open', 0);
    const closed = await server.database('closed_by_test', 0);
    await closed.owner.end();

    await server.stop();

    for (const pool of [server.admin, kept.owner, kept.superuser, closed.owner, closed.superuser]) {
      expect(pool.ended).toBe(true);
    }
  }, 180_000);
});
