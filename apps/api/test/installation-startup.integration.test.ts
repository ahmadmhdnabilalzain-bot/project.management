import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { type AppConfig, loadConfig } from '../src/config/index.js';
import { Logger } from 'nestjs-pino';
import { loadRelayConfig, loadWorkerConfig } from '../src/config/process-config.js';
import { startRelayProcess } from '../src/processes/relay-process.js';
import { startWorkerProcess } from '../src/processes/worker-process.js';
import { allowMultipleTenants } from './support/apply-migrations.js';
import {
  type PostgresFixture,
  startPostgres,
  startValkey,
  type ValkeyFixture,
} from './support/infrastructure.js';
import { TEST_INSTALLATION } from './support/installation-identity.js';
import { installationDriver } from './support/installation.js';

/**
 * Every process outside `local` and `demo` refuses a database that holds, or would take, two
 * tenants (L-059): at startup, and while it serves.
 */

const PASSWORD = 'throwaway-test-only';
const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'der' },
  publicKeyEncoding: { type: 'spki', format: 'der' },
});

let postgres: PostgresFixture;
let valkey: ValkeyFixture;
const { addTenant, addTwoTenants, forceSecondTenant, reset } = installationDriver(
  () => postgres.adminPool,
);

beforeAll(async () => {
  [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
  // Outside `local` the configuration refuses the development passwords.
  await postgres.adminPool.query(`alter role pm_app password '${PASSWORD}'`);
  await postgres.adminPool.query(`alter role pm_relay password '${PASSWORD}'`);
  await postgres.adminPool.query(`alter role pm_auditor password '${PASSWORD}'`);
});

afterAll(async () => {
  await Promise.all([postgres.stop(), valkey.stop()]);
});

beforeEach(reset);

const urlAs = (role: 'pm_app' | 'pm_relay' | 'pm_auditor'): string =>
  Object.assign(new URL(postgres.urlFor(role)), { password: PASSWORD }).toString();

type Profile = 'local' | 'demo' | 'production';

/** The containers speak no TLS, which the production profile takes only when told to. */
const PLAINTEXT_SERVERS = { DATABASE_ALLOW_PLAINTEXT: 'true', VALKEY_ALLOW_PLAINTEXT: 'true' };

/**
 * A configuration that loads, with only the profile replaced: `production` cannot be configured
 * yet (no managed session key provider exists), and the guard depends on the profile alone.
 */
const apiConfig = (profile: Profile): AppConfig => ({
  ...loadConfig({
    NODE_ENV: 'test',
    ATTACHMENT_SCANNER: 'clamav',
    // Nothing is scanned here: the scanner is only asked once a file is confirmed.
    CLAMAV_HOST: '127.0.0.1',
    DEPLOYMENT_PROFILE: 'local',
    TELEMETRY_MODE: 'off',
    LOG_LEVEL: 'silent',
    DATABASE_URL: urlAs('pm_app'),
  }),
  deploymentProfile: profile,
});

const relayConfig = (profile: Profile) =>
  loadRelayConfig({
    NODE_ENV: 'test',
    DEPLOYMENT_PROFILE: profile,
    ...TEST_INSTALLATION,
    ...PLAINTEXT_SERVERS,
    TELEMETRY_MODE: 'off',
    LOG_LEVEL: 'silent',
    VALKEY_URL: valkey.url,
    EVENTS_RELAY_DATABASE_URL: urlAs('pm_relay'),
    EVENTS_RELAY_HEALTH_PORT: '0',
    EVENTS_SIGNING_KEY_ID: 'k1',
    EVENTS_SIGNING_PRIVATE_KEY: privateKey.toString('base64'),
    HOST: '127.0.0.1',
  });

const workerConfig = (profile: Profile) => {
  const config = loadWorkerConfig(
    {
      NODE_ENV: 'test',
      DEPLOYMENT_PROFILE: profile,
      ...TEST_INSTALLATION,
      ...PLAINTEXT_SERVERS,
      TELEMETRY_MODE: 'off',
      LOG_LEVEL: 'silent',
      VALKEY_URL: valkey.url,
      DATABASE_URL: urlAs('pm_app'),
      AUDIT_VERIFY_DATABASE_URL: urlAs('pm_auditor'),
      EVENTS_WORKER_HEALTH_PORT: '0',
      ATTACHMENT_SCANNER: 'clamav',
      CLAMAV_HOST: '127.0.0.1',
      S3_REGION: 'auto',
      S3_BUCKET: 'pm-files',
      S3_ACCESS_KEY_ID: 'sweeper-key-id',
      S3_SECRET_ACCESS_KEY: 'sweeper-secret-value',
      S3_DOCUMENT_ACCESS_KEY_ID: 'documents-key-id',
      S3_DOCUMENT_SECRET_ACCESS_KEY: 'documents-secret-value',
      // No store and no timers here: the sweep, the document jobs and the timers have their own tests.
      ATTACHMENT_ORPHAN_SWEEP: 'off',
      MODULES_DISABLED: 'quality,client-decisions,document-control,tendering',
      WORKFLOW_TIMERS: 'off',
      EVENTS_VERIFY_PUBLIC_KEYS: `k1:${publicKey.toString('base64')}`,
      HOST: '127.0.0.1',
    },
    { withRelay: false },
  );
  return config;
};

/** The two background processes, started as their entry points start them. */
const BACKGROUND = {
  relay: (profile: Profile) => startRelayProcess(relayConfig(profile), []),
  worker: (profile: Profile) => startWorkerProcess(workerConfig(profile), []),
};

/** The API, the relay and the worker, each started and then stopped. */
const STARTS = {
  api: async (profile: Profile): Promise<void> => {
    await (await createApp(apiConfig(profile))).close();
  },
  relay: async (profile: Profile): Promise<void> => {
    await (await BACKGROUND.relay(profile)).stop();
  },
  worker: async (profile: Profile): Promise<void> => {
    await (await BACKGROUND.worker(profile)).stop();
  },
};

describe.each(Object.entries(STARTS))('starting the %s', (_process, start) => {
  it('works in production with no tenant yet and with one', async () => {
    await expect(start('production')).resolves.toBeUndefined();
    await addTenant('A');
    await expect(start('production')).resolves.toBeUndefined();
  });

  it('is refused in production when there are two tenants', async () => {
    await addTwoTenants();

    await expect(start('production')).rejects.toMatchObject({
      code: 'INSTALLATION_HAS_MANY_TENANTS',
    });
  });

  it('is refused in production while the database would take a second tenant', async () => {
    await allowMultipleTenants(postgres.adminPool);

    await expect(start('production')).rejects.toMatchObject({
      code: 'INSTALLATION_ACCEPTS_MANY_TENANTS',
    });
  });

  it('is refused in production when the database cannot be asked', async () => {
    await executeGrant('revoke');
    try {
      await expect(start('production')).rejects.toMatchObject({ code: 'INSTALLATION_UNVERIFIED' });
    } finally {
      await executeGrant('grant');
    }
  });

  it.each(['local', 'demo'] as const)('works in %s with two tenants', async (profile) => {
    await addTwoTenants();

    await expect(start(profile)).resolves.toBeUndefined();
  });
});

const executeGrant = (change: 'revoke' | 'grant') =>
  postgres.adminPool.query(
    `${change} execute on function installation_tenant_state() ${change === 'grant' ? 'to' : 'from'} pm_app, pm_relay`,
  );

describe('a recheck that cannot run', () => {
  it('shows in the API readiness body without turning it red, and clears again', async () => {
    const app = await createApp(apiConfig('production'), {
      installationWatch: { exit: vi.fn(), intervalMs: 50 },
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const installation = async (status: 'up' | 'down'): Promise<void> => {
      await vi.waitFor(async () => {
        const response = await app.inject({ method: 'GET', url: '/api/ready' });
        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({
          status: 'ready',
          checks: { installation: status },
        });
      });
    };
    try {
      await installation('up');
      await executeGrant('revoke');
      await installation('down');
      await executeGrant('grant');
      await installation('up');
    } finally {
      await executeGrant('grant');
      await app.close();
    }
  });

  it.each(Object.entries(BACKGROUND))(
    'shows in the %s readiness body without turning it red',
    async (_process, start) => {
      const running = await start('production');
      const ready = async () => {
        const url = `http://127.0.0.1:${String(running.healthPort)}/readyz`;
        const response = await fetch(url);
        return { code: response.status, body: await response.json() };
      };
      const shows = (status: 'up' | 'down') => ({
        code: 200,
        body: { status: 'ready', checks: { installation: status } },
      });
      try {
        // The relay is unready until its first tick has gone through.
        await vi.waitFor(async () => {
          expect(await ready()).toMatchObject(shows('up'));
        });
        await executeGrant('revoke');
        await expect(running.installationCheck?.()).rejects.toMatchObject({
          code: 'INSTALLATION_UNVERIFIED',
        });
        expect(await ready()).toMatchObject(shows('down'));
      } finally {
        await executeGrant('grant');
        await running.stop();
      }
    },
  );
});

describe('a second tenant appearing while a process serves', () => {
  it.each([
    ['a second tenant appears', forceSecondTenant, 'HAS_MANY_TENANTS', 'more than one tenant'],
    [
      'the database is set to take a second one',
      () => allowMultipleTenants(postgres.adminPool),
      'ACCEPTS_MANY_TENANTS',
      'accepts more than one tenant',
    ],
  ])('closes the API and exits 1 when %s', async (_name, change, code, message) => {
    await addTenant('A');
    const exit = vi.fn<(code: number) => void>();
    const app = await createApp(apiConfig('production'), {
      installationWatch: { exit, intervalMs: 50 },
    });
    const fatal = vi.spyOn(app.get(Logger), 'fatal');
    const closed = vi.fn();
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onClose', (_instance, done) => {
        closed();
        done();
      });
    await app.listen({ host: '127.0.0.1', port: 0 });

    await change();

    await vi.waitFor(
      () => {
        expect(exit).toHaveBeenCalledWith(1);
      },
      { timeout: 10_000 },
    );
    expect(closed).toHaveBeenCalled();
    expect(fatal).toHaveBeenCalledWith(
      expect.objectContaining({
        code: `INSTALLATION_${code}`,
        message: expect.stringContaining(message) as unknown,
      }),
    );
  });

  it('ends the relay process with exit code 1, saying why', async () => {
    await addTenant('A');
    const printed: string[] = [];
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', 'test/support/process-entry.ts', 'relay', '0', '200'],
      {
        env: {
          PATH: process.env['PATH'] ?? '',
          NODE_ENV: 'test',
          DEPLOYMENT_PROFILE: 'production',
          ...TEST_INSTALLATION,
          ...PLAINTEXT_SERVERS,
          TELEMETRY_MODE: 'off',
          HOST: '127.0.0.1',
          VALKEY_URL: valkey.url,
          EVENTS_RELAY_DATABASE_URL: urlAs('pm_relay'),
          EVENTS_RELAY_HEALTH_PORT: '0',
          EVENTS_SIGNING_KEY_ID: 'k1',
          EVENTS_SIGNING_PRIVATE_KEY: privateKey.toString('base64'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    try {
      const exited = new Promise<number | null>((resolve) => child.once('close', resolve));
      child.stdout.on('data', (chunk: Buffer) => printed.push(chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => printed.push(chunk.toString()));
      await vi.waitFor(
        () => {
          expect(printed.join('')).toContain('relay started');
        },
        { timeout: 30_000 },
      );

      await forceSecondTenant();

      expect(await exited).toBe(1);
      expect(printed.join('')).toContain('INSTALLATION_HAS_MANY_TENANTS');
    } finally {
      child.kill('SIGKILL');
    }
  }, 60_000);
});
