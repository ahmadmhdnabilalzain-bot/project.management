import { describe, expect, it } from 'vitest';
import { createConsumerRegistry, defineConsumer } from './define-consumer.js';
import { DeadLetterQueue, type FailedJob, type FailedJobSource } from './dead-letter.js';

const consumer = defineConsumer({
  name: 'alpha.first',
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

function setup(jobs: FakeJob[]) {
  const lines: string[] = [];
  const write = (fields: Readonly<Record<string, unknown>>, message: string): void => {
    lines.push(JSON.stringify({ fields, message }));
  };
  const queues: string[] = [];
  const source: FailedJobSource = {
    getFailed: () => Promise.resolve(jobs),
    getJob: (id) => Promise.resolve(jobs.find((job) => job.id === id)),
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
    expect(result.requeued).toEqual(['e1', 'e2']);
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
});
