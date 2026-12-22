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
  closeCalls: number;
  errorListener?: (error: Error) => void;
  failedListener?: (job: QueueJob | undefined, error: Error) => void;
}

/** `closeFails`: true for every worker, or the set of queue names whose close rejects (mutable, so a test can heal them). */
function harness(
  memory = GOOD_POLICY,
  failOnQueue?: string,
  closeFails: boolean | Set<string> = false,
  withThird = false,
) {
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
    const record: CreatedWorker = { queueName, process, options, closed: false, closeCalls: 0 };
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
        record.closeCalls += 1;
        const fails = closeFails instanceof Set ? closeFails.has(queueName) : closeFails;
        if (fails) {
          return Promise.reject(new TypeError('close failed postgres://user:pw@host/db'));
        }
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
      withScope: (): never => {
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
      module: 'workflow',
      subscribes: ['workflow.closed.v1'],
      ordering: 'none',
      runAs: { systemCapability: 'test.first' },
      concurrency: 3,
      maxAttempts: 4,
      handler: () => Promise.resolve(),
    }),
    defineConsumer({
      name: 'beta.second',
      module: 'workflow',
      subscribes: ['workflow.closed.v1'],
      ordering: 'none',
      runAs: { originalActor: true },
      handler: () => Promise.resolve(),
    }),
    ...(withThird
      ? [
          defineConsumer({
            name: 'gamma.third',
            module: 'workflow',
            subscribes: ['workflow.closed.v1'],
            ordering: 'none',
            runAs: { originalActor: true },
            handler: () => Promise.resolve(),
          }),
        ]
      : []),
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
    // A transactional consumer keeps BullMQ's own stall limit.
    expect(created.map((worker) => worker.options.maxStalledCount)).toEqual([undefined, undefined]);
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
    expect(first(created).closeCalls).toBe(1);
    const cleanup = logs.find((line) => line.message === 'cleanup after failed start');
    expect(cleanup).toMatchObject({
      level: 'error',
      fields: { service: 'worker', cause: 'AggregateError' },
    });
    expect(logs.some((line) => line.message === 'worker close failed')).toBe(true);
    // The worker that would not close is still tracked, so the set is not started a second time.
    await expect(workers.start()).rejects.toThrow(/already started/);
  });

  it('closes every worker even when some fail, keeps the failed ones, and a second close finishes them', async () => {
    const failing = new Set(['events.alpha.first', 'events.gamma.third']);
    const { workers, created, logs } = harness(GOOD_POLICY, undefined, failing, true);
    await workers.start();

    const error = await workers.close().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toHaveLength(2);
    expect((error as AggregateError).message).toContain('2 of 3');
    // The aggregate holds sanitised errors only: no message, stack or cause of the originals.
    const carried = (error as AggregateError).errors as Error[];
    expect(carried.map((item) => item.message)).toEqual([
      'alpha.first: TypeError',
      'gamma.third: TypeError',
    ]);
    expect(carried.every((item) => item.cause === undefined)).toBe(true);
    const serialised = JSON.stringify([
      carried.map((item) => [item.message, item.stack, item.cause]),
      (error as AggregateError).message,
      logs,
    ]);
    expect(serialised).not.toContain('postgres://');
    expect(serialised).not.toContain('user:pw');
    // All three closes were awaited, not just the first to fail.
    expect(created.map((worker) => worker.closeCalls)).toEqual([1, 1, 1]);
    expect(created.map((worker) => worker.closed)).toEqual([false, true, false]);
    const failures = logs.filter((line) => line.message === 'worker close failed');
    expect(failures.map((line) => line.fields)).toEqual([
      { service: 'worker', consumer: 'alpha.first', cause: 'TypeError' },
      { service: 'worker', consumer: 'gamma.third', cause: 'TypeError' },
    ]);
    // The set still counts as started, so it cannot be started over the two it still holds.
    await expect(workers.start()).rejects.toThrow(/already started/);

    failing.clear();
    await workers.close();

    // The two retained workers were closed again; the one already closed was left alone.
    expect(created.map((worker) => worker.closeCalls)).toEqual([2, 1, 2]);
    expect(created.every((worker) => worker.closed)).toBe(true);
    await workers.start();
    expect(created).toHaveLength(6);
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
