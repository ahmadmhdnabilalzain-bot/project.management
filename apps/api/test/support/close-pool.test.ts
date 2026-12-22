import { EventEmitter } from 'node:events';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { closablePool } from './close-pool.js';

/** Like pg: `end()` resolves while the sockets of its clients are still closing. */
class FakePool extends EventEmitter {
  end(): Promise<void> {
    return Promise.resolve();
  }
}

describe('closing a test pool', () => {
  it('waits until every client has closed its connection, not only until end() returns', async () => {
    const pool = new FakePool();
    const close = closablePool(pool as unknown as pg.Pool);
    const client = new EventEmitter();
    pool.emit('connect', client);
    let closed = false;

    const closing = close().then(() => {
      closed = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(closed).toBe(false);

    client.emit('end');
    await closing;
    expect(closed).toBe(true);
  });
});
