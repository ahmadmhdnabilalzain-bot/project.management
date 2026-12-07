import { describe, expect, it, vi } from 'vitest';
import type * as ShutdownGuard from './shutdown-guard.js';

const adminShutdown = (): Error =>
  Object.assign(new Error('terminating connection'), { code: '57P01' });

/** A fresh copy of the module, so the shutdown flag starts false in each test. */
const freshGuard = async (): Promise<typeof ShutdownGuard> => {
  vi.resetModules();
  return import('./shutdown-guard.js');
};

describe('shutdown guard for integration-test pools', () => {
  it('throws 57P01 before shutdown has begun, so a server that vanishes mid-test fails loudly', async () => {
    const guard = await freshGuard();

    expect(() => {
      guard.onIdleClientError(adminShutdown());
    }).toThrow('terminating connection');
  });

  it('ignores 57P01 once shutdown has begun', async () => {
    const guard = await freshGuard();
    guard.beginContainerShutdown();

    expect(() => {
      guard.onIdleClientError(adminShutdown());
    }).not.toThrow();
  });

  it('still throws every other error during shutdown', async () => {
    const guard = await freshGuard();
    guard.beginContainerShutdown();

    expect(() => {
      guard.onIdleClientError(Object.assign(new Error('boom'), { code: '57014' }));
    }).toThrow('boom');
    expect(() => {
      guard.onIdleClientError(new Error('no code'));
    }).toThrow('no code');
  });
});
