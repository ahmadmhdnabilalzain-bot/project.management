import { describe, expect, it } from 'vitest';
import { createSubscriptionLookup, queueNameFor } from '../subscriptions.js';
import { InMemoryEventMetrics } from '../observability/ports.js';
import { HighWaterGate } from './high-water.js';
import { runRelayLoop } from './relay-loop.js';
import type { EventRelay, TickOutcome } from './relay.js';
import { assertValkeyPolicy, parseInfo, toMemoryReport } from './valkey.js';

describe('queue names and subscriptions', () => {
  it('names one queue per consumer', () => {
    expect(queueNameFor('document-control.outcome')).toBe('events.document-control.outcome');
  });

  it('matches exact event types only', () => {
    const lookup = createSubscriptionLookup([
      { name: 'a', subscribes: ['workflow.closed.v1'] },
      { name: 'b', subscribes: ['workflow.closed.v1', 'x.y.v1'] },
    ]);
    expect(lookup.consumersFor('workflow.closed.v1')).toEqual(['a', 'b']);
    expect(lookup.consumersFor('workflow.closed.v2')).toEqual([]);
    expect(lookup.consumersFor('workflow.*')).toEqual([]);
    expect(lookup.allConsumers()).toEqual(['a', 'b']);
  });
});

describe('INFO parsing', () => {
  const info = '# Memory\r\nused_memory:1000\r\nmaxmemory:2000\r\nmaxmemory_policy:noeviction\r\n';

  it('reads the three fields the relay needs', () => {
    expect(toMemoryReport(parseInfo(info))).toEqual({
      maxmemoryPolicy: 'noeviction',
      maxmemoryBytes: 2000,
      usedMemoryBytes: 1000,
    });
  });

  it('turns a missing field into a refusal, never a silent pass', () => {
    const report = toMemoryReport(parseInfo('# Memory\r\nused_memory:1000\r\n'));
    expect(() => {
      assertValkeyPolicy(report);
    }).toThrow(/maxmemory-policy/);
    expect(() => {
      assertValkeyPolicy({ ...report, maxmemoryPolicy: 'noeviction' });
    }).toThrow(/maxmemory/);
  });
});

describe('HighWaterGate hysteresis', () => {
  const limit = 1_000;

  it('pauses on queue depth and resumes only below 80% of the limit', () => {
    const gate = new HighWaterGate(limit);
    expect(gate.evaluate({ memoryRatio: 0.1, maxWaiting: 1_001 })).toBe('queue_depth');
    expect(gate.evaluate({ memoryRatio: 0.1, maxWaiting: 900 })).toBe('queue_depth');
    expect(gate.evaluate({ memoryRatio: 0.1, maxWaiting: 799 })).toBeUndefined();
  });

  it('memory takes precedence over queue depth', () => {
    const gate = new HighWaterGate(limit);
    expect(gate.evaluate({ memoryRatio: 0.9, maxWaiting: 5_000 })).toBe('memory');
  });

  it('does not pause exactly at the marks', () => {
    const gate = new HighWaterGate(limit);
    expect(gate.evaluate({ memoryRatio: 0.8, maxWaiting: limit })).toBeUndefined();
  });
});

describe('InMemoryEventMetrics', () => {
  it('keys series by sorted labels and accumulates counters', () => {
    const metrics = new InMemoryEventMetrics();
    metrics.increment('c', { b: '2', a: '1' });
    metrics.increment('c', { a: '1', b: '2' }, 2);
    expect(metrics.read('c', { a: '1', b: '2' })).toBe(3);
    expect(metrics.read('c')).toBeUndefined();
  });
});

describe('runRelayLoop', () => {
  const run = async (script: (() => Promise<TickOutcome>)[], pollIntervalMs = 100) => {
    const controller = new AbortController();
    const waits: number[] = [];
    const logs: Record<string, unknown>[] = [];
    let index = 0;
    const relay = {
      tick: () => {
        const step = script[index];
        index += 1;
        if (index >= script.length) {
          controller.abort();
        }
        return step === undefined ? Promise.resolve<TickOutcome>({ kind: 'idle' }) : step();
      },
    } as unknown as EventRelay;
    await runRelayLoop(
      {
        relay,
        settings: { pollIntervalMs },
        logger: {
          info: () => undefined,
          warn: () => undefined,
          error: (fields) => {
            logs.push(fields);
          },
        },
        sleep: (ms) => {
          waits.push(ms);
          return Promise.resolve();
        },
        random: () => 1,
      },
      controller.signal,
    );
    return { waits, logs };
  };

  const published = (overrides: Partial<Extract<TickOutcome, { kind: 'published' }>> = {}) =>
    Promise.resolve<TickOutcome>({
      kind: 'published',
      claimed: 1,
      marked: 1,
      full: false,
      transportFailed: false,
      ...overrides,
    });

  it('goes straight to the next tick after a full batch, and sleeps the poll interval when idle', async () => {
    const { waits } = await run([
      () => published({ full: true }),
      () => Promise.resolve({ kind: 'idle' }),
    ]);
    expect(waits).toEqual([100]);
  });

  it('backs off after a tick error, logs only the error class, and recovers', async () => {
    const { waits, logs } = await run([
      () => Promise.reject(new Error('connect ECONNREFUSED password=hunter2')),
      () => Promise.reject(new Error('again')),
      () => published(),
    ]);
    expect(waits).toEqual([1_000, 2_000, 100]);
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(logs)).not.toContain('hunter2');
    expect(logs[0]).toMatchObject({ code: 'RELAY_TICK_FAILED', cause: 'Error', failures: 1 });
  });

  it('backs off after a transport failure instead of hammering Valkey', async () => {
    const { waits } = await run([() => published({ transportFailed: true })]);
    expect(waits).toEqual([1_000]);
  });

  it('stops promptly when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    let ticks = 0;
    await runRelayLoop(
      {
        relay: {
          tick: () => {
            ticks += 1;
            return Promise.resolve<TickOutcome>({ kind: 'idle' });
          },
        } as unknown as EventRelay,
        settings: { pollIntervalMs: 1 },
        logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
        sleep: () => Promise.resolve(),
      },
      controller.signal,
    );
    expect(ticks).toBe(0);
  });
});
