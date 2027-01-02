/** The recurring jobs inside the worker process: what a stop of the process does to them. */
import { Outbox } from '../src/platform/events/outbox.js';
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadWorkerConfig } from '../src/config/process-config.js';
import { canonicalCopyConsumer } from '../src/platform/documents/jobs/canonical-copy.consumer.js';
import { defineJob } from '../src/platform/jobs/define-job.js';
import { InMemoryObjectStorage } from '../src/platform/storage/index.js';
import { startWorkerProcess } from '../src/processes/worker-process.js';
import { type EventsFixture, startEventsFixture, waitFor } from './events/support.js';

let fixture: EventsFixture;

beforeAll(async () => {
  fixture = await startEventsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('a stopping worker process', () => {
  it('tells a running job to stop, waits for it, and starts no more', async () => {
    let runs = 0;
    let finished = false;
    const job = defineJob({
      name: 'test.worker-stop',
      module: 'workflow',
      everyMs: 200,
      timeLimitMs: 60_000,
      create: () => ({
        run: async ({ signal }) => {
          runs += 1;
          while (!signal.aborted) {
            await pause(20);
          }
          await pause(200);
          finished = true;
          return {};
        },
      }),
    });
    const { publicKey } = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'der' },
    });
    const config = loadWorkerConfig(
      {
        NODE_ENV: 'test',
        DEPLOYMENT_PROFILE: 'local',
        TELEMETRY_MODE: 'off',
        LOG_LEVEL: 'silent',
        HOST: '127.0.0.1',
        EVENTS_WORKER_HEALTH_PORT: '0',
        ATTACHMENT_ORPHAN_SWEEP: 'off',
        VALKEY_URL: fixture.valkey.url,
        DATABASE_URL: fixture.postgres.urlFor('pm_app'),
        EVENTS_VERIFY_PUBLIC_KEYS: `k1:${publicKey.toString('base64')}`,
      },
      { withRelay: false },
    );
    const worker = await startWorkerProcess(config, [], { jobDefinitions: [job] });
    await waitFor('the run', () => (runs > 0 ? true : undefined));

    await expect(worker.stop()).resolves.toBe(true);

    expect(finished).toBe(true);
    await pause(600);
    expect(runs).toBe(1);
  });
});

describe('a worker on a server that cannot confine what reads uploads', () => {
  const start = (problem: string | null) => {
    const { publicKey } = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'der' },
    });
    const config = loadWorkerConfig(
      {
        NODE_ENV: 'test',
        DEPLOYMENT_PROFILE: 'local',
        TELEMETRY_MODE: 'off',
        LOG_LEVEL: 'silent',
        HOST: '127.0.0.1',
        EVENTS_WORKER_HEALTH_PORT: '0',
        ATTACHMENT_ORPHAN_SWEEP: 'off',
        VALKEY_URL: fixture.valkey.url,
        DATABASE_URL: fixture.postgres.urlFor('pm_app'),
        EVENTS_VERIFY_PUBLIC_KEYS: `k1:${publicKey.toString('base64')}`,
      },
      { withRelay: false },
    );
    const reader = canonicalCopyConsumer({
      outbox: new Outbox(),
      compositor: { canonicalize: () => Promise.reject(new Error('not run')) },
      storage: new InMemoryObjectStorage(),
      maxSourceBytes: 1,
    });
    return startWorkerProcess(config, [reader], {
      jobDefinitions: [],
      confinement: () => Promise.resolve(problem),
    });
  };
  const ready = async (port: number) => {
    const answer = await fetch(`http://127.0.0.1:${String(port)}/readyz`);
    return { status: answer.status, body: (await answer.json()) as { checks: object } };
  };

  it.each([
    ['is not ready, so that a rollout stops there', 'It needs Landlock.', 503, 'down'],
    ['is ready where it can', null, 200, 'up'],
  ])('%s', async (_what, problem, status, check) => {
    const worker = await start(problem);
    try {
      const answer = await ready(worker.healthPort);

      expect(answer.status).toBe(status);
      expect(answer.body.checks).toMatchObject({ confinement: check, database: 'up' });
    } finally {
      await worker.stop();
    }
  });
});
