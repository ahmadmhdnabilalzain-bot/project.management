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
  failedListener?: (job: QueueJob | undefined, error: Error) => void;
}

function harness(memory = GOOD_POLICY, failOnQueue?: string, closeFails = false) {
  const created: CreatedWorker[] = [];
  const logs: { level: string; fields: Record<string, unknown>; message: string }[] = [];
  const log =
    (level: string) =>
    (fields: Readonly<Record<string, unknown>>, message: string): void => {
      logs.push({ level, fields: { ...fields }, message });
    };
  const workerFactory: QueueWorkerFactory = (queueName, process, options) => {
    if (queueName === failOnQueue) {
      throw new Error('cannot create the worker');
    }
    const record: CreatedWorker = { queueName, process, options, closed: false };
    created.push(record);
    const worker: QueueWorker = {
      on: (event: 'error' | 'failed', listener: never) => {
        if (event === 'error') {
          record.errorListener = listener;
        } else {
          record.failedListener = listener;
        }
      },
      close: () => {
        record.closed = true;
        return closeFails ? Promise.reject(new TypeError('close failed')) : Promise.resolve();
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

  it('closes the workers it already started when a later consumer fails to start, and can start again', async () => {
    const { workers, created } = harness(GOOD_POLICY, 'events.beta.second');
    await expect(workers.start()).rejects.toThrow('cannot create the worker');
    expect(created.map((worker) => worker.queueName)).toEqual(['events.alpha.first']);
    expect(first(created).closed).toBe(true);
    await expect(workers.start()).rejects.toThrow('cannot create the worker');
  });

  it('keeps the original start error when cleaning up fails too, and logs the cleanup failure', async () => {
    const { workers, created, logs } = harness(GOOD_POLICY, 'events.beta.second', true);
    await expect(workers.start()).rejects.toThrow('cannot create the worker');
    expect(first(created).closed).toBe(true);
    const cleanup = logs.find((line) => line.message === 'cleanup after failed start');
    expect(cleanup).toMatchObject({
      level: 'error',
      fields: { service: 'worker', cause: 'TypeError' },
    });
    // The failed cleanup does not leave the set stuck: it can try to start again.
    await expect(workers.start()).rejects.toThrow('cannot create the worker');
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

  describe('the dead-letter log, written when BullMQ reports a failed job', () => {
    const deadLetters = (logs: { message: string; fields: Record<string, unknown> }[]) =>
      logs.filter((line) => line.message === 'event dead-lettered');

    it('does not log when a retryable failure still has attempts left', async () => {
      const { workers, created, logs } = harness();
      await workers.start();
      first(created).failedListener?.(
        { id: 'e1', data: {}, attemptsMade: 1 },
        new Error('HANDLER_RETRYABLE'),
      );
      expect(deadLetters(logs)).toHaveLength(0);
    });

    it("logs once, with the attempt, when the consumer's attempts are used up", async () => {
      const { workers, created, logs } = harness();
      await workers.start();
      first(created).failedListener?.(
        { id: 'e1', data: {}, attemptsMade: 4 },
        new Error('HANDLER_RETRYABLE'),
      );
      expect(deadLetters(logs)).toHaveLength(1);
      expect(deadLetters(logs)[0]).toMatchObject({
        level: 'error',
        fields: {
          service: 'worker',
          consumer: 'alpha.first',
          eventId: 'e1',
          code: 'HANDLER_RETRYABLE',
          attempt: 4,
        },
      });
    });

    it('logs at once for a non-retryable reason on the first attempt', async () => {
      const { workers, created, logs } = harness();
      await workers.start();
      first(created).failedListener?.(
        { id: 'e1', data: {}, attemptsMade: 1 },
        new Error('INVALID_ENVELOPE_SIGNATURE'),
      );
      expect(deadLetters(logs)[0]?.fields).toMatchObject({ code: 'INVALID_ENVELOPE_SIGNATURE' });
    });

    it('reports a stalled job as JOB_STALLED, whatever attempts are left, not as a handler error', async () => {
      const { workers, created, logs } = harness();
      await workers.start();
      first(created).failedListener?.(
        { id: 'e1', data: {}, attemptsMade: 1 },
        new Error('job stalled more than allowable limit'),
      );
      expect(deadLetters(logs)).toHaveLength(1);
      expect(deadLetters(logs)[0]?.fields).toMatchObject({ code: 'JOB_STALLED' });
    });

    it('survives a failed event with no job', async () => {
      const { workers, created, logs } = harness();
      await workers.start();
      first(created).failedListener?.(
        undefined,
        new Error('job stalled more than allowable limit'),
      );
      expect(deadLetters(logs)[0]?.fields).toMatchObject({ code: 'JOB_STALLED', attempt: 0 });
    });
  });

  it('does not log the dead letter itself from the processor', async () => {
    const { workers, created, logs } = harness();
    await workers.start();
    await first(created)
      .process({ id: 'e1', data: {}, attemptsMade: 0 })
      .catch(() => undefined);
    expect(logs.filter((line) => line.message === 'event dead-lettered')).toHaveLength(0);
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
