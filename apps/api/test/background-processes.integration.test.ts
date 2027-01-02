import { type ChildProcess, spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:net';
import { workflowClosedV1 } from '@pm/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runWithRequestContext } from '../src/platform/context/request-context.js';
import { Outbox } from '../src/platform/events/outbox.js';
import {
  type EventsFixture,
  startEventsFixture,
  TENANT_A,
  validPayload,
  waitFor,
} from './events/support.js';
import { startSilentServer } from './support/silent-server.js';
import { type StallProxy, startStallProxy } from './support/stall-proxy.js';

/**
 * The path a deployment runs: an API transaction writes an outbox row, the relay process
 * publishes it, the worker process hands it to a consumer. Each effect happens exactly once,
 * also when a process is stopped in mid-batch.
 */

let fixture: EventsFixture;
/** Between the processes and Valkey, so a test can take Valkey away. */
let valkeyLink: StallProxy;
let valkeyUrl: string;
const children = new Set<ChildProcess>();
const output: string[] = [];

const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'der' },
  publicKeyEncoding: { type: 'spki', format: 'der' },
});

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });
  });

interface Child {
  readonly process: ChildProcess;
  readonly base: string;
  /** Resolves with the exit code once the process has ended. */
  readonly exited: Promise<number | null>;
}

/** `demo-worker` runs `worker --with-relay`, which needs passwords that are not dev defaults. */
const DEMO_PASSWORD = 'process-test-password';
const demoUrl = (role: 'pm_app' | 'pm_relay' | 'pm_timer' | 'pm_auditor'): string => {
  const url = new URL(fixture.postgres.urlFor(role));
  url.password = DEMO_PASSWORD;
  return url.href;
};

type Role = 'relay' | 'worker' | 'demo-worker' | 'idle-relay' | 'idle-worker';

async function start(
  role: Role,
  handlerDelayMs = 0,
  extra: Readonly<Record<string, string>> = {},
): Promise<Child> {
  const port = await freePort();
  const shared = {
    PATH: process.env['PATH'] ?? '',
    NODE_ENV: 'test',
    DEPLOYMENT_PROFILE: 'local',
    TELEMETRY_MODE: 'off',
    HOST: '127.0.0.1',
    VALKEY_URL: valkeyUrl,
  };
  const own: Record<string, string> = role.endsWith('relay')
    ? {
        EVENTS_RELAY_DATABASE_URL: fixture.postgres.urlFor('pm_relay'),
        EVENTS_RELAY_HEALTH_PORT: String(port),
        EVENTS_RELAY_POLL_INTERVAL_MS: '50',
        EVENTS_SIGNING_KEY_ID: 'k1',
        EVENTS_SIGNING_PRIVATE_KEY: privateKey.toString('base64'),
      }
    : {
        DATABASE_URL: fixture.postgres.urlFor('pm_app'),
        EVENTS_WORKER_HEALTH_PORT: String(port),
        EVENTS_VERIFY_PUBLIC_KEYS: `k1:${publicKey.toString('base64')}`,
      };
  if (role === 'demo-worker') {
    Object.assign(own, {
      DEPLOYMENT_PROFILE: 'demo',
      // No store here: the job's own tests are elsewhere.
      ATTACHMENT_ORPHAN_SWEEP: 'off',
      // The document jobs need their identity to start; nothing listens at this store.
      S3_ENDPOINT: 'http://127.0.0.1:1',
      S3_REGION: 'auto',
      S3_BUCKET: 'none',
      S3_DOCUMENT_ACCESS_KEY_ID: 'none',
      S3_DOCUMENT_SECRET_ACCESS_KEY: 'process-test-storage',
      DATABASE_URL: demoUrl('pm_app'),
      WORKFLOW_TIMER_DATABASE_URL: demoUrl('pm_timer'),
      AUDIT_VERIFY_DATABASE_URL: demoUrl('pm_auditor'),
      EVENTS_RELAY_DATABASE_URL: demoUrl('pm_relay'),
      EVENTS_RELAY_POLL_INTERVAL_MS: '50',
      EVENTS_SIGNING_KEY_ID: 'k1',
      EVENTS_SIGNING_PRIVATE_KEY: privateKey.toString('base64'),
    });
  }
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', 'test/support/process-entry.ts', role, String(handlerDelayMs)],
    { env: { ...shared, ...own, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  children.add(child);
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => {
      children.delete(child);
      resolve(code);
    });
  });
  const base = `http://127.0.0.1:${String(port)}`;
  await waitFor(`${role} to be ready`, async () =>
    (await status(`${base}/readyz`)) === 200 ? true : undefined,
  );
  return { process: child, base, exited };
}

/** The HTTP status, or 0 while nothing listens. */
const status = (url: string): Promise<number> =>
  fetch(url).then(
    (response) => response.status,
    () => 0,
  );

const stop = (child: Child): Promise<number | null> => {
  child.process.kill('SIGTERM');
  return child.exited;
};

let version = 0;
const aggregate = crypto.randomUUID();

/** What a module does inside its own request: the row commits with the business change. */
const emit = (count: number): Promise<string[]> =>
  runWithRequestContext({ requestId: 'req-process-test', tenantId: TENANT_A }, () =>
    fixture.database.withTenant(TENANT_A, async (tx) => {
      const outbox = new Outbox();
      const ids: string[] = [];
      for (let index = 0; index < count; index += 1) {
        version += 1;
        ids.push(
          await outbox.emit(tx, workflowClosedV1, {
            aggregateId: aggregate,
            aggregateVersion: version,
            payload: validPayload(),
            actor: { type: 'system' },
          }),
        );
      }
      return ids;
    }),
  );

const handled = async (): Promise<string[]> => {
  const result = await fixture.postgres.adminPool.query<{ event_id: string }>(
    'select event_id from t_handled order by event_id',
  );
  return result.rows.map((row) => row.event_id);
};

const waitForHandled = (ids: readonly string[]): Promise<true> =>
  waitFor(
    `${String(ids.length)} handled events`,
    async () => ((await handled()).length >= ids.length ? true : undefined),
    60_000,
  );

beforeAll(async () => {
  fixture = await startEventsFixture();
  const valkey = new URL(fixture.valkey.url);
  valkeyLink = await startStallProxy({ host: valkey.hostname, port: Number(valkey.port) });
  valkeyUrl = `redis://127.0.0.1:${String(valkeyLink.port)}`;
  // No unique key: a doubled effect must show as a second row.
  await fixture.postgres.adminPool.query('create table t_handled (event_id uuid not null)');
  await fixture.postgres.adminPool.query('grant select, insert on t_handled to pm_app');
});

beforeEach(async () => {
  output.length = 0;
  await fixture.postgres.adminPool.query('truncate t_handled');
});

afterEach(() => {
  children.forEach((child) => child.kill('SIGKILL'));
});

afterAll(async () => {
  await valkeyLink.stop();
  await fixture.stop();
});

describe('the relay and worker processes', () => {
  it('deliver a committed row to its consumer once, and stop cleanly on SIGTERM', async () => {
    const worker = await start('worker');
    const relay = await start('relay');

    const ids = await emit(3);
    await waitForHandled(ids);

    await expect(stop(relay)).resolves.toBe(0);
    await expect(stop(worker)).resolves.toBe(0);
    expect(await handled()).toEqual([...ids].sort());
  });

  it('keep delivering while a recurring job of the worker fails', async () => {
    // A store nothing listens at: the orphan sweep fails at its first listing.
    const worker = await start('worker', 0, {
      S3_ENDPOINT: 'http://127.0.0.1:1',
      S3_REGION: 'auto',
      S3_BUCKET: 'none',
      S3_ACCESS_KEY_ID: 'none',
      S3_SECRET_ACCESS_KEY: 'process-test-storage',
    });
    const relay = await start('relay');

    const line = await waitFor('the job’s log line', () =>
      output
        .join('')
        .split('\n')
        .find(
          (entry) =>
            entry.includes('job run finished') && entry.includes('attachments.orphan-sweep'),
        ),
    );
    const ids = await emit(3);
    await waitForHandled(ids);

    expect(JSON.parse(line)).toMatchObject({
      job: 'attachments.orphan-sweep',
      outcome: 'failed',
    });
    expect(line).not.toContain('process-test-storage');
    await expect(Promise.all([stop(relay), stop(worker)])).resolves.toEqual([0, 0]);
  });

  it('lose and double nothing when both are stopped in mid-batch', async () => {
    const worker = await start('worker', 250);
    const relay = await start('relay');
    const ids = await emit(20);
    await waitFor('the first effect', async () =>
      (await handled()).length > 0 ? true : undefined,
    );

    await expect(Promise.all([stop(relay), stop(worker)])).resolves.toEqual([0, 0]);
    const beforeRestart = (await handled()).length;
    // A graceful stop finishes and acknowledges its active jobs: none waits to be found stalled.
    expect(await fixture.connection.llen('bull:events.test.recorder:active')).toBe(0);
    const workerAgain = await start('worker');
    const relayAgain = await start('relay');
    await waitForHandled(ids);

    expect(beforeRestart).toBeLessThan(ids.length);
    expect(await handled()).toEqual([...ids].sort());
    await Promise.all([stop(relayAgain), stop(workerAgain)]);
  });

  it('run as one demo process with --with-relay, whose one port reports both', async () => {
    const setPasswords = async (password: (role: string) => string): Promise<void> => {
      for (const role of ['pm_app', 'pm_relay', 'pm_timer', 'pm_auditor']) {
        await fixture.postgres.adminPool.query(`alter role ${role} password '${password(role)}'`);
      }
    };
    await setPasswords(() => DEMO_PASSWORD);
    try {
      const both = await start('demo-worker');

      const ids = await emit(2);
      await waitForHandled(ids);
      const ready = (await (await fetch(`${both.base}/readyz`)).json()) as { checks: object };

      expect(Object.keys(ready.checks).sort()).toEqual([
        'auditAnchor',
        'auditDatabase',
        'database',
        'relay',
        'relayDatabase',
        'timerDatabase',
        'valkey',
      ]);
      // The relay's login gains the runtime role: the one port must say so.
      await fixture.postgres.adminPool.query('grant pm_app to pm_relay');
      try {
        await waitFor('the relay login check to fail', async () =>
          (await fetch(`${both.base}/readyz`)).status === 503 ? true : undefined,
        );
      } finally {
        await fixture.postgres.adminPool.query('revoke pm_app from pm_relay');
      }
      await expect(stop(both)).resolves.toBe(0);
    } finally {
      await setPasswords((role) => `${role}_dev`);
    }
  });

  it('print one JSON object per line, also when a start is refused', async () => {
    const run = async (env: Record<string, string>): Promise<[number | null, string[]]> => {
      const printed: string[] = [];
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', 'test/support/process-entry.ts', 'relay'],
        {
          env: { PATH: process.env['PATH'] ?? '', NODE_ENV: 'test', TELEMETRY_MODE: 'off', ...env },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      children.add(child);
      child.stdout.on('data', (chunk: Buffer) => printed.push(chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => printed.push(chunk.toString()));
      const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
      children.delete(child);
      return [code, printed.join('').split('\n').filter(Boolean)];
    };
    const wrongPassword = new URL(fixture.postgres.urlFor('pm_relay'));
    wrongPassword.password = 'not-the-password';

    const hung = await startSilentServer();
    for (const env of [
      {},
      {
        VALKEY_URL: hung.url,
        EVENTS_RELAY_DATABASE_URL: fixture.postgres.urlFor('pm_relay'),
        EVENTS_SIGNING_KEY_ID: 'k1',
        EVENTS_SIGNING_PRIVATE_KEY: privateKey.toString('base64'),
      },
      {
        VALKEY_URL: valkeyUrl,
        EVENTS_RELAY_DATABASE_URL: wrongPassword.href,
        EVENTS_SIGNING_KEY_ID: 'k1',
        EVENTS_SIGNING_PRIVATE_KEY: privateKey.toString('base64'),
      },
    ]) {
      const [code, printed] = await run(env);

      expect(code).toBe(1);
      expect(printed.length).toBeGreaterThan(0);
      for (const line of printed) {
        expect(JSON.parse(line)).toMatchObject({ service: 'relay' });
      }
      expect(printed.join('')).not.toContain('not-the-password');
    }
    await hung.close();
  });

  it('start without any consumer, say so once, and leave no row waiting', async () => {
    const worker = await start('idle-worker');
    const relay = await start('idle-relay');

    const [id] = await emit(1);
    // Nobody subscribes, so the row ends as published and is never quarantined (ADR-0013).
    await waitFor('the unsubscribed row to be published', async () => {
      const row = await fixture.postgres.adminPool.query<{ done: boolean }>(
        'select published_at is not null and quarantined_at is null as done from outbox_event where id = $1',
        [id],
      );
      return row.rows[0]?.done === true ? true : undefined;
    });

    const notices = output
      .join('')
      .split('\n')
      .filter((line) => line.includes('no consumer is registered'));
    expect(notices).toHaveLength(1);
    expect(JSON.parse(notices[0] ?? '{}')).toMatchObject({ level: 'info', service: 'worker' });
    await Promise.all([stop(relay), stop(worker)]);
  });

  it('turn unready while Valkey is down and recover without a restart', async () => {
    const worker = await start('worker');
    const relay = await start('relay');

    valkeyLink.stall();
    const ids = await emit(2);
    await waitFor('relay unready', async () =>
      (await status(`${relay.base}/readyz`)) === 503 ? true : undefined,
    );
    expect(await status(`${relay.base}/healthz`)).toBe(200);

    valkeyLink.resume();
    await waitForHandled(ids);

    expect(await handled()).toEqual([...ids].sort());
    expect(await status(`${relay.base}/readyz`)).toBe(200);
    await Promise.all([stop(relay), stop(worker)]);
  });
});
