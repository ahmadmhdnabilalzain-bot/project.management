import { describe, expect, it } from 'vitest';
import { switchesWithOff } from '../../test/support/module-switches.js';
import type { RelayConfig, WorkerConfig } from '../config/process-config.js';
import type { ConsumerDefinition } from '../platform/events/consumers/define-consumer.js';
import { startRelayProcess } from './relay-process.js';
import { startWorkerProcess } from './worker-process.js';

/** The refusal comes before anything connects, so only the switches and the consumers are read. */
const moduleSwitches = switchesWithOff('attendance', 'payroll');
const consumers = [{ name: 'gate-log', module: 'attendance' }] as unknown as ConsumerDefinition[];
const refusal = /"attendance" cannot be switched off: consumer "gate-log"/;

describe('background processes and switched-off modules', () => {
  it('the worker refuses to start', async () => {
    const config = { moduleSwitches } as unknown as WorkerConfig;
    await expect(startWorkerProcess(config, consumers)).rejects.toThrow(refusal);
  });

  it('the relay refuses to start', async () => {
    const config = { moduleSwitches } as unknown as RelayConfig;
    await expect(startRelayProcess(config, consumers)).rejects.toThrow(refusal);
  });
});
