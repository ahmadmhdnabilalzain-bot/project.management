import { describe, expect, it } from 'vitest';
import { createConsumerRegistry, defineConsumer } from './define-consumer.js';
import {
  DeadLetterQueue,
  PartialRequeueError,
  type FailedJob,
  type FailedJobSource,
} from './dead-letter.js';

const consumer = defineConsumer({
  name: 'alpha.first',
  module: 'workflow',
  subscribes: ['workflow.closed.v1'],
  ordering: 'none',
  runAs: { systemCapability: 'test.first' },
  handler: () => Promise.resolve(),
});

class FakeJob implements FailedJob {
  retried: { resetAttemptsMade: boolean } | undefined;
  removed = false;
  constructor(
    readonly id: string,
    readonly finishedOn: number,
    public failedReason: string | undefined,
    readonly data: unknown = { tenantId: 'tenant-1', payload: { secret: 'CANARY-PAYLOAD' } },
    readonly name = 'workflow.closed.v1',
    readonly attemptsMade = 1,
  ) {}
  retry(_state: 'failed', options: { resetAttemptsMade: boolean }): Promise<void> {
    this.retried = options;
    this.failedReason = undefined; // BullMQ clears the reason on retry
    return Promise.resolve();
  }
  remove(): Promise<void> {
    this.removed = true;
    return Promise.resolve();
  }
}

function setup(jobs: FakeJob[], reads: [number, number][] = []) {
  const lines: string[] = [];
  const write = (fields: Readonly<Record<string, unknown>>, message: string): void => {
    lines.push(JSON.stringify({ fields, message }));
  };
  const queues: string[] = [];
  const source: FailedJobSource = {
    failedCount: () => Promise.resolve(jobs.length),
    failedOldestFirst: (start, end) => {
      reads.push([start, end]);
      const ordered = [...jobs].sort((left, right) => left.finishedOn - right.finishedOn);
      return Promise.resolve(ordered.slice(start, end + 1));
    },
    close: () => Promise.resolve(),
  };
  const dlq = new DeadLetterQueue(
    createConsumerRegistry([consumer]),
    (queueName) => {
      queues.push(queueName);
      return source;
    },
    { info: write, warn: write, error: write },
  );
  return { dlq, lines, queues };
}

const jobs = () => [
  new FakeJob('e3', 3_000, 'HANDLER_NON_RETRYABLE'),
  new FakeJob('e1', 1_000, 'INVALID_ENVELOPE_SIGNATURE'),
  new FakeJob('e2', 2_000, 'HANDLER_RETRYABLE', 'not an object'),
];

describe('DeadLetterQueue', () => {
  it('lists the failed events oldest first, by ids and codes only', async () => {
    const { dlq, lines, queues } = setup(jobs());
    const entries = await dlq.list('alpha.first');
    expect(entries.map((entry) => entry.eventId)).toEqual(['e1', 'e2', 'e3']);
    expect(entries[0]).toEqual({
      eventId: 'e1',
      eventType: 'workflow.closed.v1',
      tenantId: 'tenant-1',
      attempts: 1,
      reasonCode: 'INVALID_ENVELOPE_SIGNATURE',
      failedAt: new Date(1_000),
    });
    expect(entries[1]?.tenantId).toBeUndefined();
    expect(JSON.stringify(entries)).not.toContain('CANARY-PAYLOAD');
    expect(lines.join('\n')).not.toContain('CANARY-PAYLOAD');
    expect(queues).toEqual(['events.alpha.first']);
  });

  it('honours the limit', async () => {
    const { dlq } = setup(jobs());
    expect(await dlq.list('alpha.first', { limit: 2 })).toHaveLength(2);
  });

  it('refuses a consumer that is not registered', async () => {
    const { dlq } = setup(jobs());
    await expect(dlq.list('nobody.here')).rejects.toThrow(/Unknown consumer/);
  });

  it('requeues one event with its attempts reset, and leaves the others', async () => {
    const all = jobs();
    const { dlq, lines } = setup(all);
    const result = await dlq.requeue('alpha.first', { eventId: 'e2' });
    expect(result.requeued).toEqual(['e2']);
    expect(all.find((job) => job.id === 'e2')?.retried).toEqual({ resetAttemptsMade: true });
    expect(all.filter((job) => job.retried !== undefined)).toHaveLength(1);
    expect(lines.some((line) => line.includes('dlq.requeue'))).toBe(true);
  });

  it('logs the reason the event failed with, even though a retry clears it', async () => {
    const { dlq, lines } = setup(jobs());
    await dlq.requeue('alpha.first', { eventId: 'e3' });
    expect(lines.find((line) => line.includes('dlq.requeue'))).toContain('HANDLER_NON_RETRYABLE');
  });

  it('requeues the oldest events first up to the limit', async () => {
    const all = jobs();
    const { dlq } = setup(all);
    const result = await dlq.requeue('alpha.first', { all: true }, { limit: 2 });
    // e1 is a signature failure and is skipped, so the oldest two others move.
    expect(result.requeued).toEqual(['e2', 'e3']);
    expect(result.skipped).toEqual(['e1']);
  });

  it('says so when the event to requeue is not in the failed set', async () => {
    const { dlq } = setup(jobs());
    await expect(dlq.requeue('alpha.first', { eventId: 'missing' })).rejects.toThrow(
      /No failed event/,
    );
  });

  it('discards only with a reason, and logs the reason', async () => {
    const all = jobs();
    const { dlq, lines } = setup(all);
    await expect(dlq.discard('alpha.first', 'e1', '  ')).rejects.toThrow(/needs a reason/);
    await dlq.discard('alpha.first', 'e1', 'duplicate of a manual fix');
    expect(all.find((job) => job.id === 'e1')?.removed).toBe(true);
    expect(lines.join('\n')).toContain('duplicate of a manual fix');
  });

  it('refuses to requeue an INVALID_ENVELOPE_SIGNATURE event by id unless forced', async () => {
    const all = jobs();
    const { dlq } = setup(all);
    await expect(dlq.requeue('alpha.first', { eventId: 'e1' })).rejects.toThrow(/security signal/);
    expect(all.find((job) => job.id === 'e1')?.retried).toBeUndefined();
    const forced = await dlq.requeue('alpha.first', { eventId: 'e1' }, { force: true });
    expect(forced.requeued).toEqual(['e1']);
  });

  it('skips signature failures in a bulk requeue, and moves them with force', async () => {
    const all = jobs();
    const { dlq } = setup(all);
    const result = await dlq.requeue('alpha.first', { all: true });
    expect(result).toEqual({ requeued: ['e2', 'e3'], skipped: ['e1'] });
    expect(all.find((job) => job.id === 'e1')?.retried).toBeUndefined();
    const forced = await setup(jobs()).dlq.requeue('alpha.first', { all: true }, { force: true });
    expect(forced.requeued).toEqual(['e1', 'e2', 'e3']);
    expect(forced.skipped).toEqual([]);
  });

  it('reads the failed set a page at a time and stops when it has enough', async () => {
    const many = Array.from(
      { length: 250 },
      (_, index) => new FakeJob(`j${String(index)}`, index, 'HANDLER_NON_RETRYABLE'),
    );
    const reads: [number, number][] = [];
    const { dlq } = setup(many, reads);
    expect(await dlq.list('alpha.first', { limit: 5 })).toHaveLength(5);
    expect(reads).toEqual([[0, 99]]);
    reads.length = 0;
    const result = await dlq.requeue('alpha.first', { all: true }, { limit: 150 });
    expect(result.requeued).toHaveLength(150);
    expect(reads).toEqual([
      [0, 99],
      [100, 199],
    ]);
  });

  const many = (count: number) =>
    Array.from(
      { length: count },
      (_, index) => new FakeJob(`j${String(index)}`, index, 'HANDLER_NON_RETRYABLE'),
    );

  it('finds an event beyond the first page, and reads on until an empty page', async () => {
    const reads: [number, number][] = [];
    const { dlq } = setup(many(130), reads);
    const result = await dlq.requeue('alpha.first', { eventId: 'j120' });
    expect(result.requeued).toEqual(['j120']);
    expect(reads).toEqual([
      [0, 99],
      [100, 199],
    ]);
    reads.length = 0;
    await expect(dlq.requeue('alpha.first', { eventId: 'missing' })).rejects.toThrow(
      /No failed event/,
    );
    // 130 jobs: the second page is short but not empty, so the walk takes one more read.
    expect(reads).toEqual([
      [0, 99],
      [100, 199],
      [200, 299],
    ]);
  });

  it('needs one more, empty, read when the failed set is exactly one page', async () => {
    const reads: [number, number][] = [];
    const { dlq } = setup(many(100), reads);
    const entries = await dlq.list('alpha.first', { limit: 1000 });
    expect(entries).toHaveLength(100);
    expect(reads).toEqual([
      [0, 99],
      [100, 199],
    ]);
  });

  it('does not stop at a short page that is not the last (BullMQ drops jobs whose hash is gone)', async () => {
    const reads: [number, number][] = [];
    const lines: string[] = [];
    const write = (fields: Readonly<Record<string, unknown>>, message: string): void => {
      lines.push(JSON.stringify({ fields, message }));
    };
    // Page 0 returns 60 of 100 positions, page 1 returns 100, page 2 is empty.
    const pages: FakeJob[][] = [
      Array.from(
        { length: 60 },
        (_, i) => new FakeJob(`a${String(i)}`, i, 'HANDLER_NON_RETRYABLE'),
      ),
      Array.from(
        { length: 100 },
        (_, i) => new FakeJob(`b${String(i)}`, 1_000 + i, 'HANDLER_NON_RETRYABLE'),
      ),
      [],
    ];
    const source: FailedJobSource = {
      failedCount: () => Promise.resolve(pages.flat().length),
      failedOldestFirst: (start, end) => {
        reads.push([start, end]);
        return Promise.resolve(pages[start / 100] ?? []);
      },
      close: () => Promise.resolve(),
    };
    const dlq = new DeadLetterQueue(createConsumerRegistry([consumer]), () => source, {
      info: write,
      warn: write,
      error: write,
    });
    const entries = await dlq.list('alpha.first', { limit: 1000 });
    expect(entries).toHaveLength(160);
    expect(reads).toEqual([
      [0, 99],
      [100, 199],
      [200, 299],
    ]);
  });

  it('logs whether a requeue was forced', async () => {
    const plain = setup(jobs());
    await plain.dlq.requeue('alpha.first', { eventId: 'e2' });
    expect(plain.lines.find((line) => line.includes('dlq.requeue'))).toContain('"forced":false');
    const forced = setup(jobs());
    await forced.dlq.requeue('alpha.first', { eventId: 'e1' }, { force: true });
    expect(forced.lines.find((line) => line.includes('dlq.requeue'))).toContain('"forced":true');
  });

  it('reports the ids already moved when a bulk requeue fails partway', async () => {
    const all = jobs();
    const failing = all.find((job) => job.id === 'e3');
    if (failing === undefined) {
      throw new Error('fixture');
    }
    failing.retry = () => Promise.reject(new Error('valkey down'));
    const { dlq } = setup(all);
    const error = await dlq
      .requeue('alpha.first', { all: true })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PartialRequeueError);
    expect((error as PartialRequeueError).requeued).toEqual(['e2']);
    expect((error as PartialRequeueError).message).toContain('e2');
    expect((error as PartialRequeueError).cause).toBeInstanceOf(Error);
  });
});
