/** The scheduler against a real Valkey: once per interval, time limits, isolation and shutdown. */
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  JobScheduler,
  jobCursorKey,
  jobQueueName,
  type ScheduledJob,
} from '../src/platform/jobs/job-scheduler.js';
import type { TypedHistogram } from '../src/platform/telemetry/metrics/instruments.js';
import { recordingLogger, waitFor } from './events/support.js';
import { startStallProxy } from './support/stall-proxy.js';
import { startValkey, type ValkeyFixture } from './support/infrastructure.js';

let valkey: ValkeyFixture;
let admin: Redis;
const connections: Redis[] = [];
const schedulers: JobScheduler[] = [];

beforeAll(async () => {
  valkey = await startValkey();
  admin = new Redis(valkey.url);
});

afterEach(async () => {
  await Promise.all(schedulers.splice(0).map((scheduler) => scheduler.close()));
  connections.splice(0).forEach((connection) => {
    connection.disconnect();
  });
  await admin.flushall();
});

afterAll(async () => {
  admin.disconnect();
  await valkey.stop();
});

const connect = (maxRetriesPerRequest: number | null): Redis => {
  const connection = new Redis(valkey.url, { maxRetriesPerRequest });
  connections.push(connection);
  return connection;
};

interface Worker {
  readonly scheduler: JobScheduler;
  readonly logger: ReturnType<typeof recordingLogger>;
  readonly outcomes: string[];
}

/** One worker process's scheduler. */
function start(jobs: readonly ScheduledJob[], reconcileMs?: number): Worker {
  const logger = recordingLogger();
  const outcomes: string[] = [];
  const duration: TypedHistogram<'pm.jobs.run.duration'> = {
    record: (_seconds, attributes) => {
      outcomes.push(`${attributes['pm.job']} ${attributes['pm.job.outcome']}`);
    },
  };
  const scheduler = new JobScheduler({
    jobs,
    workerConnection: connect(null),
    commandConnection: connect(1),
    logger,
    duration,
    ...(reconcileMs === undefined ? {} : { reconcileMs }),
  });
  schedulers.push(scheduler);
  scheduler.start();
  return { scheduler, logger, outcomes };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const job = (
  name: string,
  run: ScheduledJob['run'],
  { everyMs = 60_000, timeLimitMs = 30_000 } = {},
): ScheduledJob => ({ name, run, everyMs, timeLimitMs });

const counting = (calls: number[], holdMs = 0): ScheduledJob['run'] => {
  return async () => {
    calls.push(Date.now());
    await pause(holdMs);
    return { examined: calls.length };
  };
};

const runsOf = (calls: readonly number[], atLeast: number) =>
  waitFor(`${String(atLeast)} runs`, () => (calls.length >= atLeast ? true : undefined), 15_000);

const lines = (worker: Worker, message: string) =>
  worker.logger.lines
    .map((line) => JSON.parse(line) as { fields: Record<string, unknown>; message: string })
    .filter((line) => line.message === message)
    .map((line) => line.fields);

describe('the job scheduler', () => {
  it('runs a job once for two workers, and once more for none that join later', async () => {
    const calls: number[] = [];
    const first = start([job('test.once', counting(calls))], 100);
    const second = start([job('test.once', counting(calls))], 100);

    await runsOf(calls, 1);
    start([job('test.once', counting(calls))], 100);
    await pause(1_000);

    expect(calls).toHaveLength(1);
    expect([...first.outcomes, ...second.outcomes]).toEqual(['test.once succeeded']);
    const [line, ...rest] = [first, second].flatMap((worker) => lines(worker, 'job run finished'));
    expect(rest).toEqual([]);
    expect(line).toMatchObject({ job: 'test.once', outcome: 'succeeded', examined: 1 });
    expect(line?.['durationMs']).toEqual(expect.any(Number));
  });

  it('keeps to the interval while the schedule is written again more often than it', async () => {
    const calls: number[] = [];
    start([job('test.interval', counting(calls), { everyMs: 1_000 })], 100);

    await runsOf(calls, 4);

    const gaps = calls.slice(2).map((at, index) => at - (calls[index + 1] ?? 0));
    for (const gap of gaps) {
      expect(gap).toBeGreaterThan(700);
      expect(gap).toBeLessThan(1_500);
    }
  });

  it('never runs a job beside itself, on one worker or two', async () => {
    let active = 0;
    let most = 0;
    let runs = 0;
    const slow: ScheduledJob['run'] = async () => {
      active += 1;
      most = Math.max(most, active);
      await pause(600);
      active -= 1;
      runs += 1;
      return {};
    };
    start([job('test.slow', slow, { everyMs: 200 })]);
    start([job('test.slow', slow, { everyMs: 200 })]);

    await waitFor('three runs', () => (runs >= 3 ? true : undefined), 15_000);

    expect(most).toBe(1);
  });

  it('gives up on a run past its limit, tells it to stop, and runs the others meanwhile', async () => {
    let told: AbortSignal | undefined;
    const hanging: ScheduledJob['run'] = ({ signal }) => {
      told = signal;
      return new Promise(() => undefined);
    };
    const others: number[] = [];
    const worker = start([
      job('test.hanging', hanging, { everyMs: 500, timeLimitMs: 400 }),
      job('test.other', counting(others), { everyMs: 300 }),
    ]);

    await waitFor('the limit', () =>
      worker.outcomes.includes('test.hanging timed_out') ? true : undefined,
    );
    await runsOf(others, 3);
    // Still going here, so this worker does not start it a second time.
    await waitFor('a skipped run', () =>
      worker.outcomes.includes('test.hanging skipped') ? true : undefined,
    );

    expect(told?.aborted).toBe(true);
    expect(worker.outcomes).not.toContain('test.hanging succeeded');
  });

  it('logs a failed run without its message and runs the job again', async () => {
    let calls = 0;
    const failing: ScheduledJob['run'] = () => {
      calls += 1;
      return Promise.reject(new TypeError('canary-in-the-message'));
    };
    const others: number[] = [];
    const worker = start([
      job('test.failing', failing, { everyMs: 200 }),
      job('test.other', counting(others), { everyMs: 200 }),
    ]);

    await waitFor('two failures', () => (calls >= 2 ? true : undefined));
    await runsOf(others, 2);

    expect(lines(worker, 'job run finished')).toContainEqual(
      expect.objectContaining({ job: 'test.failing', outcome: 'failed', cause: 'TypeError' }),
    );
    expect(worker.logger.lines.join()).not.toContain('canary-in-the-message');
  });

  it('asks a running job to stop and waits for it when the process stops', async () => {
    let started = false;
    let finished = false;
    const stepwise: ScheduledJob['run'] = async ({ signal }) => {
      started = true;
      while (!signal.aborted) {
        await pause(20);
      }
      await pause(200);
      finished = true;
      return {};
    };
    const worker = start([job('test.stepwise', stepwise)]);
    await waitFor('the run', () => (started ? true : undefined));

    const askedAt = Date.now();
    await worker.scheduler.close();

    // Told at once: the job's own limit would only stop it after 24 seconds.
    expect(Date.now() - askedAt).toBeLessThan(5_000);
    expect(finished).toBe(true);
    expect(worker.outcomes).toEqual(['test.stepwise succeeded']);
    schedulers.length = 0;
  });

  it('asks a step-by-step job to stop before its time limit', async () => {
    const worker = start([
      job(
        'test.stepwise',
        async ({ signal }) => {
          while (!signal.aborted) {
            await pause(20);
          }
          return { complete: 0 };
        },
        { timeLimitMs: 1_000 },
      ),
    ]);

    await waitFor('the run', () => (worker.outcomes.length > 0 ? true : undefined));

    expect(worker.outcomes).toEqual(['test.stepwise succeeded']);
  });

  it('writes the schedule again after Valkey lost its data', async () => {
    const calls: number[] = [];
    start([job('test.lost', counting(calls), { everyMs: 300 })], 200);
    await runsOf(calls, 1);
    // Past the first rewrites, so that only a later one can bring the schedule back.
    await pause(1_000);

    await admin.flushall();
    const before = calls.length;

    await runsOf(calls, before + 2);
    await expect(admin.keys(`bull:${jobQueueName('test.lost')}:*`)).resolves.not.toEqual([]);
  });

  it('gives up on a schedule write that Valkey never answers, and tries again', async () => {
    const target = new URL(valkey.url);
    const link = await startStallProxy({ host: target.hostname, port: Number(target.port) });
    const command = new Redis(`redis://127.0.0.1:${String(link.port)}`, {
      maxRetriesPerRequest: 1,
    });
    connections.push(command);
    await command.ping();
    link.stall();
    const calls: number[] = [];
    const logger = recordingLogger();
    const scheduler = new JobScheduler({
      jobs: [job('test.stalled', counting(calls), { everyMs: 300 })],
      workerConnection: connect(null),
      commandConnection: command,
      logger,
      reconcileMs: 200,
      reconcileTimeoutMs: 100,
    });
    schedulers.push(scheduler);
    scheduler.start();
    const worker = { scheduler, logger, outcomes: [] };

    // Twice: the first one that hung did not stop the next attempt.
    await waitFor('two failed attempts', () =>
      lines(worker, 'job schedule could not be written; it is tried again').length >= 2
        ? true
        : undefined,
    );

    link.resume();
    await runsOf(calls, 1);
    await scheduler.close();
    schedulers.length = 0;
    command.disconnect();
    await link.stop();
  });

  it('keeps a job’s place between runs, for whichever worker runs next', async () => {
    const seen: (string | undefined)[] = [];
    const paging: ScheduledJob['run'] = async ({ state }) => {
      const cursor = await state.read();
      seen.push(cursor);
      await state.write(cursor === undefined ? 'page-2' : undefined);
      return {};
    };
    start([job('test.paging', paging, { everyMs: 200 })]);

    await waitFor('three runs', () => (seen.length >= 3 ? true : undefined));

    expect(seen.slice(0, 3)).toEqual([undefined, 'page-2', undefined]);
    expect(jobCursorKey('test.paging')).toBe('jobs:cursor:test.paging');
  });
});
