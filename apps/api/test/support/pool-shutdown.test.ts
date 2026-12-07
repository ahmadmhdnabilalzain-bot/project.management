import { EventEmitter } from 'node:events';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { ADMIN_SHUTDOWN_SQLSTATE, createPoolShutdownGuard } from './pool-shutdown.js';

const pgError = (code: string): Error => Object.assign(new Error(`pg ${code}`), { code });

describe('createPoolShutdownGuard', () => {
  it('rethrows an admin shutdown while the tests are still running', () => {
    const guard = createPoolShutdownGuard();

    expect(() => {
      guard.onIdleClientError(pgError(ADMIN_SHUTDOWN_SQLSTATE));
    }).toThrow('pg 57P01');
  });

  it('ignores an admin shutdown once the harness has begun to stop', () => {
    const guard = createPoolShutdownGuard();
    guard.beginShutdown();

    expect(() => {
      guard.onIdleClientError(pgError(ADMIN_SHUTDOWN_SQLSTATE));
    }).not.toThrow();
  });

  it('still rethrows any other error during shutdown', () => {
    const guard = createPoolShutdownGuard();
    guard.beginShutdown();

    expect(() => {
      guard.onIdleClientError(pgError('08006'));
    }).toThrow('pg 08006');
    expect(() => {
      guard.onIdleClientError(new Error('no code'));
    }).toThrow('no code');
  });

  it('attaches the handler to a plain pool', () => {
    const guard = createPoolShutdownGuard();
    const pool = new EventEmitter() as unknown as pg.Pool;
    guard.watch(pool);
    guard.beginShutdown();

    expect(() => pool.emit('error', pgError(ADMIN_SHUTDOWN_SQLSTATE))).not.toThrow();
    expect(() => pool.emit('error', pgError('08006'))).toThrow('pg 08006');
  });
});
