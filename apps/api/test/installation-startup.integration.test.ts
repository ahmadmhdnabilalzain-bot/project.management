import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { watchAppInstallation } from '../src/bootstrap/watch-app-installation.js';
import { loadConfig } from '../src/config/index.js';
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
const { addTenant, addTwoTenants, reset } = installationDriver(() => postgres.adminPool);

beforeAll(async () => {
  [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
  // Outside `local` the configuration refuses the development passwords.
  await postgres.adminPool.query(`alter role pm_app password '${PASSWORD}'`);
  await postgres.adminPool.query(`alter role pm_relay password '${PASSWORD}'`);
});

afterAll(async () => {
  await Promise.all([postgres.stop(), valkey.stop()]);
});

beforeEach(reset);

const urlAs = (role: 'pm_app' | 'pm_relay'): string => {
  const url = new URL(postgres.urlFor(role));
  url.password = PASSWORD;
  return url.toString();
};

type Profile = 'local' | 'demo' | 'production';

const apiConfig = (profile: Profile) =>
  loadConfig({
    NODE_ENV: 'test',
    DEPLOYMENT_PROFILE: profile,
    TELEMETRY_MODE: 'off',
    LOG_LEVEL: 'silent',
    DATABASE_URL: urlAs('pm_app'),
    S3_REGION: 'auto',
    S3_BUCKET: 'pm-files',
    S3_ACCESS_KEY_ID: 'test-key-id',
    S3_SECRET_ACCESS_KEY: 'test-secret-value',
    S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
    S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
  });

const relayConfig = (profile: Profile) => {
  const config = loadRelayConfig({
    NODE_ENV: 'test',
    DEPLOYMENT_PROFILE: profile,
    TELEMETRY_MODE: 'off',
    LOG_LEVEL: 'silent',
    VALKEY_URL: valkey.url,
    EVENTS_RELAY_DATABASE_URL: urlAs('pm_relay'),
    EVENTS_RELAY_HEALTH_PORT: '0',
    EVENTS_SIGNING_KEY_ID: 'k1',
    EVENTS_SIGNING_PRIVATE_KEY: privateKey.toString('base64'),
    HOST: '127.0.0.1',
  });
  return config;
};

const workerConfig = (profile: Profile) => {
  const config = loadWorkerConfig(
    {
      NODE_ENV: 'test',
      DEPLOYMENT_PROFILE: profile,
      TELEMETRY_MODE: 'off',
      LOG_LEVEL: 'silent',
      VALKEY_URL: valkey.url,
      DATABASE_URL: urlAs('pm_app'),
      EVENTS_WORKER_HEALTH_PORT: '0',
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
    const app = await createApp(apiConfig('production'));
    watchAppInstallation(app, apiConfig('production'), { exit: vi.fn(), intervalMs: 50 });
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
        expect(await ready()).toMatchObject(shows('up'));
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
  /** The only way past the database: someone with the owner's rights turns the setting on. */
  const forceSecondTenant = async (): Promise<void> => {
    await allowMultipleTenants(postgres.adminPool);
    await addTenant('B');
  };

  it('closes the API and exits 1', async () => {
    await addTenant('A');
    const app = await createApp(apiConfig('production'));
    const exit = vi.fn<(code: number) => void>();
    const closed = vi.fn();
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onClose', (_instance, done) => {
        closed();
        done();
      });
    watchAppInstallation(app, apiConfig('production'), { exit, intervalMs: 50 });
    await app.listen({ host: '127.0.0.1', port: 0 });

    await forceSecondTenant();

    await vi.waitFor(
      () => {
        expect(exit).toHaveBeenCalledWith(1);
      },
      { timeout: 10_000 },
    );
    expect(closed).toHaveBeenCalled();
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
