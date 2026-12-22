import { describe, expect, it } from 'vitest';
import type { WorkerConfig } from '../config/process-config.js';
import { deferredDatabase } from '../platform/database/deferred-database.js';
import type { ConsumerDefinition } from '../platform/events/consumers/define-consumer.js';
import { switchesWithOff } from '../../test/support/module-switches.js';
import { startWorkerProcess } from './worker-process.js';

describe('startWorkerProcess', () => {
  // The pool check comes before any connection, so this needs no database or queue.
  it('refuses a pool the consumers could fill, before it connects to anything', async () => {
    const config = {
      database: { poolMax: 2 },
      moduleSwitches: switchesWithOff(),
    } as WorkerConfig;
    const consumer = {
      name: 'a.one',
      module: 'notifications',
      concurrency: 2,
      needsSecondConnection: true,
    } as ConsumerDefinition;
    await expect(startWorkerProcess(config, [consumer])).rejects.toThrow(/DATABASE_POOL_MAX/);
  });

  it('refuses a consumer whose database it would not bind, before it connects', async () => {
    const config = { database: { poolMax: 8 }, moduleSwitches: switchesWithOff() } as WorkerConfig;
    const consumer = {
      kind: 'transactional',
      name: 'a.two',
      module: 'notifications',
      concurrency: 1,
      needsSecondConnection: false,
      lateBound: deferredDatabase(),
    } as unknown as ConsumerDefinition;

    await expect(startWorkerProcess(config, [consumer])).rejects.toThrow(/does not bind/);
    await expect(
      startWorkerProcess(config, [consumer], { database: deferredDatabase() }),
    ).rejects.toThrow(/does not bind/);
  });
});
