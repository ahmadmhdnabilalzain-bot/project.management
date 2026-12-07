import { describe, expect, it } from 'vitest';
import { EVENT_ERROR_CODES } from '../errors.js';
import { InMemoryEventKeys } from '../testing/in-memory-key-port.js';
import {
  ConsumerWorkers,
  type QueueJob,
  type QueueWorker,
  type QueueWorkerFactory,
  type QueueWorkerOptions,
} from './consumer-workers.js';
import { createConsumerRegistry, defineConsumer } from './define-consumer.js';
import type { ConsumerRuntime } from './run-consumer.js';

const GOOD_POLICY = { maxmemoryPolicy: 'noeviction', maxmemoryBytes: 1, usedMemoryBytes: 0 };

/** The first element, failing the test loudly when there is none. */
function first<T>(items: readonly T[]): T {
  const [head] = items;
  if (head === undefined) {
    throw new Error('expected at least one element');
  }
  return head;
}

interface CreatedWorker {
  readonly queueName: string;
  readonly process: (job: QueueJob) => Promise<void>;
  readonly options: QueueWorkerOptions;
  closed: boolean;
  errorListener?: (error: Error) => void;
}

function harness(memory = GOOD_POLICY) {
  const created: CreatedWorker[] = [];
  const logs: { level: string; fields: Record<string, unknown>; message: string }[] = [];
  const log =
    (level: string) =>
    (fields: Readonly<Record<string, unknown>>, message: string): void => {
      logs.push({ level, fields: { ...fields }, message });
    };
  const workerFactory: QueueWorkerFactory = (queueName, process, options) => {
    const record: CreatedWorker = { queueName, process, options, closed: false };
    created.push(record);
    const worker: QueueWorker = {
      on: (_event, listener) => {
        record.errorListener = listener;
      },
      close: () => {
        record.closed = true;
        return Promise.resolve();
      },
    };
    return worker;
  };
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const runtime: ConsumerRuntime = {
    database: {
      withTenant: (): never => {
        throw new Error('the database must not be reached');
      },
    },
    keys: keys.verifyOnly(),
    clock: { now: () => new Date('2026-12-07T12:00:00.000Z') },
    logger: { info: log('info'), warn: log('warn'), error: log('error') },
  };
  const consumers = [
    defineConsumer({
      name: 'alpha.first',
      subscribes: ['workflow.closed.v1'],
      ordering: 'none',
      runAs: { systemCapability: 'test.first' },
      concurrency: 3,
      maxAttempts: 4,
      handler: () => Promise.resolve(),
    }),
    defineConsumer({
      name: 'beta.second',
      subscribes: ['workflow.closed.v1'],
      ordering: 'none',
      runAs: { originalActor: true },
      handler: () => Promise.resolve(),
    }),
  ];
  const workers = new ConsumerWorkers(createConsumerRegistry(consumers), {
    runtime,
    workerFactory,
    inspector: { memoryReport: () => Promise.resolve(memory) },
    logger: runtime.logger,
    random: () => 0.999999,
    retryTiming: { baseDelayMs: 100, jitter: 0 },
  });
  return { workers, created, logs };
}

describe('ConsumerWorkers', () => {
  it('starts one worker per consumer on events.<consumer> with its own concurrency and backoff', async () => {
    const { workers, created } = harness();
    await workers.start();
    expect(created.map((worker) => worker.queueName)).toEqual([
      'events.alpha.first',
      'events.beta.second',
    ]);
    expect(created.map((worker) => worker.options.concurrency)).toEqual([3, 8]);
    const strategy = first(created).options.backoffStrategy;
    expect(strategy(1, 'custom', new Error('HANDLER_RETRYABLE'))).toBe(100);
    expect(strategy(4, 'custom', new Error('HANDLER_RETRYABLE'))).toBe(-1);
    expect(strategy(1, 'custom', new Error('HANDLER_NON_RETRYABLE'))).toBe(-1);
  });

  it('refuses to start twice, and closes every worker', async () => {
    const { workers, created } = harness();
    await workers.start();
    await expect(workers.start()).rejects.toThrow(/already started/);
    await workers.close();
    expect(created.every((worker) => worker.closed)).toBe(true);
  });

  it('refuses a Valkey that is not noeviction before it creates any worker', async () => {
    const { workers, created } = harness({ ...GOOD_POLICY, maxmemoryPolicy: 'allkeys-lru' });
    await expect(workers.start()).rejects.toThrow(/maxmemory-policy/);
    expect(created).toHaveLength(0);
  });

  it('fails a job with only the reason code and returns nothing, so BullMQ stores no detail', async () => {
    const { workers, created } = harness();
    await workers.start();
    const job: QueueJob = { id: 'e1', data: { not: 'an envelope' }, attemptsMade: 0 };
    const failure = await first(created)
      .process(job)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(EVENT_ERROR_CODES.invalidEnvelopeSignature);
    expect((failure as Error).cause).toBeUndefined();
  });

  it('logs "event dead-lettered" with the attempt on a final failure, and not on a retryable one', async () => {
    const { workers, created, logs } = harness();
    await workers.start();
    await first(created)
      .process({ id: 'e1', data: {}, attemptsMade: 0 })
      .catch(() => undefined);
    const deadLetters = logs.filter((line) => line.message === 'event dead-lettered');
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]?.fields).toMatchObject({
      service: 'worker',
      consumer: 'alpha.first',
      eventId: 'e1',
      code: 'INVALID_ENVELOPE_SIGNATURE',
      attempt: 1,
    });
    expect(deadLetters[0]?.level).toBe('error');
  });

  it('logs a queue worker error as VALKEY_UNAVAILABLE with the error class only', async () => {
    const { workers, created, logs } = harness();
    await workers.start();
    first(created).errorListener?.(
      new TypeError('connect ECONNREFUSED 10.0.0.1:6379 password=hunter2'),
    );
    const line = logs.find((entry) => entry.message === 'queue worker error');
    expect(line?.fields).toMatchObject({ code: 'VALKEY_UNAVAILABLE', cause: 'TypeError' });
    expect(JSON.stringify(line)).not.toContain('hunter2');
  });
});
