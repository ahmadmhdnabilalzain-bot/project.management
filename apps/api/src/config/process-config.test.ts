import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { scrubString } from '../platform/redaction/sensitive-data.js';
import { ConfigValidationError } from './load-config.js';
import {
  loadRelayConfig,
  loadSweeperConfig,
  loadSweeperConfigFromProcess,
  loadWorkerConfig,
} from './process-config.js';
import { TEST_INSTALLATION } from '../../test/support/installation-identity.js';
import { TEST_SCANNER } from '../../test/support/scanner-environment.js';

const RELAY_URL = 'postgres://pm_relay:r3lay-pass@db:5432/pm?sslmode=verify-full';
const APP_URL = 'postgres://pm_app:app-pass@db:5432/pm?sslmode=verify-full';
const BASE = {
  NODE_ENV: 'production',
  DEPLOYMENT_PROFILE: 'production',
  ...TEST_SCANNER,
  ...TEST_INSTALLATION,
  TELEMETRY_MODE: 'off',
};
const RELAY_ENV = {
  ...BASE,
  VALKEY_URL: 'rediss://valkey:6379',
  EVENTS_RELAY_DATABASE_URL: RELAY_URL,
  EVENTS_SIGNING_KEY_ID: 'k1',
  EVENTS_SIGNING_PRIVATE_KEY: 'c2lnbmluZw==',
};
const WORKER_ENV = {
  ...BASE,
  VALKEY_URL: 'rediss://valkey:6379',
  DATABASE_URL: APP_URL,
  WORKFLOW_TIMER_DATABASE_URL: 'postgres://pm_timer:timer-pass@db:5432/pm?sslmode=verify-full',
  AUDIT_VERIFY_DATABASE_URL: 'postgres://pm_auditor:audit-pass@db:5432/pm?sslmode=verify-full',
  EVENTS_VERIFY_PUBLIC_KEYS: 'k1:cHVibGlj, k2:cHVibGlj',
  S3_REGION: 'me-central-1',
  S3_BUCKET: 'files',
  S3_ACCESS_KEY_ID: 'sweeper',
  S3_SECRET_ACCESS_KEY: 'sweeper-secret',
  S3_DOCUMENT_ACCESS_KEY_ID: 'documents',
  S3_DOCUMENT_SECRET_ACCESS_KEY: 'documents-secret',
  RENDERER_URL: 'http://renderer:3000',
  RENDERER_USERNAME: 'worker',
  RENDERER_PASSWORD: 'renderer-password',
};

const problems = (load: () => unknown): string[] => {
  try {
    load();
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      return error.issues.map((issue) => issue.variable);
    }
    throw error;
  }
  return [];
};

describe('the client folder in the relay and the worker', () => {
  const dir = mkdtempSync(join(tmpdir(), 'client-'));
  writeFileSync(
    join(dir, 'modules.json'),
    JSON.stringify({ schemaVersion: 1, disabled: ['attendance'] }),
  );
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ['relay', () => loadRelayConfig({ ...RELAY_ENV, CLIENT_DIR: dir })],
    ['worker', () => loadWorkerConfig({ ...WORKER_ENV, CLIENT_DIR: dir }, { withRelay: false })],
  ])('switches off what CLIENT_DIR lists in the %s', (_process, load) => {
    expect(load().moduleSwitches.disabled).toEqual(['attendance', 'regulations']);
  });
});

describe('relay configuration', () => {
  it('needs no API database, object storage or verify keys', () => {
    const config = loadRelayConfig(RELAY_ENV);

    expect(config.serviceName).toBe('relay');
    expect(config.database.url).toBe(RELAY_URL);
    expect(config.signing).toEqual({ keyId: 'k1', privateKey: 'c2lnbmluZw==' });
    expect(config.healthPort).toBe(3001);
  });

  it('keeps published events 14 days unless told otherwise, and never under 3', () => {
    const load = (days: string) => () =>
      loadRelayConfig({ ...RELAY_ENV, EVENTS_OUTBOX_RETENTION_DAYS: days });

    expect(loadRelayConfig(RELAY_ENV).outboxRetentionDays).toBe(14);
    expect(load('3')().outboxRetentionDays).toBe(3);
    expect(load('90')().outboxRetentionDays).toBe(90);
    expect(problems(load('2'))).toContain('EVENTS_OUTBOX_RETENTION_DAYS');
    expect(problems(load('91'))).toContain('EVENTS_OUTBOX_RETENTION_DAYS');
  });

  it('names every missing variable', () => {
    expect(problems(() => loadRelayConfig(BASE))).toEqual(
      expect.arrayContaining([
        'VALKEY_URL',
        'EVENTS_RELAY_DATABASE_URL',
        'EVENTS_SIGNING_KEY_ID',
        'EVENTS_SIGNING_PRIVATE_KEY',
      ]),
    );
  });

  it('refuses a development default password outside local', () => {
    const env = {
      ...RELAY_ENV,
      EVENTS_RELAY_DATABASE_URL: 'postgres://pm_relay:pm_relay_dev@db/pm?sslmode=verify-full',
    };

    expect(problems(() => loadRelayConfig(env))).toContain('EVENTS_RELAY_DATABASE_URL');
  });

  it('refuses a lease shorter than the publish timeout plus its margin', () => {
    const env = {
      ...RELAY_ENV,
      EVENTS_RELAY_LEASE_SECONDS: '10',
      EVENTS_RELAY_PUBLISH_TIMEOUT_MS: '8000',
    };

    expect(problems(() => loadRelayConfig(env))).toContain('EVENTS_RELAY_LEASE_SECONDS');
  });

  it('draws the lease boundary at the publish timeout, its margin and one second', () => {
    const load = (timeout: string) => () =>
      loadRelayConfig({
        ...RELAY_ENV,
        EVENTS_RELAY_LEASE_SECONDS: '10',
        EVENTS_RELAY_PUBLISH_TIMEOUT_MS: timeout,
      });

    expect(load('4000')).not.toThrow();
    expect(load('4001')).toThrow(/EVENTS_RELAY_LEASE_SECONDS.*EVENTS_RELAY_PUBLISH_TIMEOUT_MS/s);
  });
});

describe('a password too short to redact', () => {
  it.each([
    [
      'the relay login',
      'EVENTS_RELAY_DATABASE_URL',
      'postgres://pm_relay:q79z@db/pm?sslmode=verify-full',
    ],
    ['Valkey', 'VALKEY_URL', 'rediss://:q79z@valkey:6379'],
  ])('is refused for %s in production', (_name, variable, value) => {
    expect(problems(() => loadRelayConfig({ ...RELAY_ENV, [variable]: value }))).toEqual([
      variable,
    ]);
  });

  it('is refused for the worker login in production', () => {
    const env = { ...WORKER_ENV, DATABASE_URL: 'postgres://pm_app:q79z@db/pm?sslmode=verify-full' };

    expect(problems(() => loadWorkerConfig(env, { withRelay: false }))).toEqual(['DATABASE_URL']);
  });
});

describe('worker configuration', () => {
  it('reads the runtime login and the verify keys', () => {
    const config = loadWorkerConfig(WORKER_ENV, { withRelay: false });

    expect(config.serviceName).toBe('worker');
    expect(config.database.url).toBe(APP_URL);
    expect(config.verifyKeys).toEqual([
      { keyId: 'k1', publicKey: 'cHVibGlj' },
      { keyId: 'k2', publicKey: 'cHVibGlj' },
    ]);
    expect(config.healthPort).toBe(3002);
    expect(config.relay).toBeNull();
  });

  it.each(['EVENTS_SIGNING_PRIVATE_KEY', 'EVENTS_RELAY_DATABASE_URL'])(
    'refuses to hold %s, which belongs to the relay alone',
    (variable) => {
      const env = { ...WORKER_ENV, [variable]: RELAY_URL };

      expect(problems(() => loadWorkerConfig(env, { withRelay: false }))).toContain(variable);
    },
  );

  it('refuses --with-relay outside the demo profile', () => {
    const env = { ...WORKER_ENV, ...RELAY_ENV };

    expect(() => loadWorkerConfig(env, { withRelay: true })).toThrow(/--with-relay.*demo/s);
  });

  it.each(['local', 'production', undefined])(
    'refuses --with-relay with the profile %s',
    (profile) => {
      const env = { ...WORKER_ENV, ...RELAY_ENV, DEPLOYMENT_PROFILE: profile };

      expect(() => loadWorkerConfig(env, { withRelay: true })).toThrow(/--with-relay.*demo/s);
    },
  );

  it('refuses two verify keys under one id', () => {
    const env = { ...WORKER_ENV, EVENTS_VERIFY_PUBLIC_KEYS: 'k1:cHVibGlj,k1:b3RoZXI=' };

    expect(() => loadWorkerConfig(env, { withRelay: false })).toThrow(
      /EVENTS_VERIFY_PUBLIC_KEYS.*once/s,
    );
  });

  it('carries the relay configuration with --with-relay in the demo profile', () => {
    const env = { ...RELAY_ENV, ...WORKER_ENV, DEPLOYMENT_PROFILE: 'demo' };

    const config = loadWorkerConfig(env, { withRelay: true });

    expect(config.relay?.database.url).toBe(RELAY_URL);
    expect(config.database.url).toBe(APP_URL);
  });

  it('refuses a malformed verify key entry without echoing it', () => {
    const env = { ...WORKER_ENV, EVENTS_VERIFY_PUBLIC_KEYS: 'nokeyid' };

    expect(() => loadWorkerConfig(env, { withRelay: false })).toThrow(/EVENTS_VERIFY_PUBLIC_KEYS/);
    expect(() => loadWorkerConfig(env, { withRelay: false })).not.toThrow(/nokeyid/);
  });
});

describe('the renderer of the document jobs in production', () => {
  const without = {
    ...WORKER_ENV,
    RENDERER_URL: undefined,
    RENDERER_USERNAME: undefined,
    RENDERER_PASSWORD: undefined,
  };

  it('is required while document control is on', () => {
    expect(() => loadWorkerConfig(without, { withRelay: false })).toThrow(/RENDERER_URL/);
  });

  it('is not required outside the production profile', () => {
    const demo = { ...without, DEPLOYMENT_PROFILE: 'demo' };

    expect(loadWorkerConfig(demo, { withRelay: false }).renderer).toBeNull();
  });

  it('is not required when document control is off', () => {
    const off = {
      ...without,
      MODULES_DISABLED: 'quality,client-decisions,document-control,tendering',
    };

    expect(loadWorkerConfig(off, { withRelay: false }).renderer).toBeNull();
  });
});

describe('the deployment profile in a production build', () => {
  const loaders = [
    ['relay', (env: Record<string, string>) => loadRelayConfig({ ...RELAY_ENV, ...env })],
    [
      'worker',
      (env: Record<string, string>) =>
        loadWorkerConfig({ ...WORKER_ENV, ...env }, { withRelay: false }),
    ],
  ] as const;

  it.each(loaders)('is never "local" for the %s', (_name, load) => {
    expect(problems(() => load({ DEPLOYMENT_PROFILE: 'local' }))).toContain('DEPLOYMENT_PROFILE');
  });
});

describe('logins a process must not be handed', () => {
  const owner = 'postgres://pm_migrator:x-strong@db:5432/app?sslmode=verify-full';
  const processes = [
    [
      'relay',
      'DATABASE_MIGRATION_URL',
      (extra: Record<string, string>) =>
        loadRelayConfig({ ...RELAY_ENV, DEPLOYMENT_PROFILE: 'demo', ...extra }),
    ],
    [
      'relay',
      'DATABASE_URL',
      (extra: Record<string, string>) =>
        loadRelayConfig({ ...RELAY_ENV, DEPLOYMENT_PROFILE: 'demo', ...extra }),
    ],
    [
      'worker',
      'DATABASE_MIGRATION_URL',
      (extra: Record<string, string>) =>
        loadWorkerConfig(
          { ...WORKER_ENV, DEPLOYMENT_PROFILE: 'demo', ...extra },
          { withRelay: false },
        ),
    ],
    [
      'demo worker',
      'DATABASE_MIGRATION_URL',
      (extra: Record<string, string>) =>
        loadWorkerConfig(
          { ...RELAY_ENV, ...WORKER_ENV, DEPLOYMENT_PROFILE: 'demo', ...extra },
          { withRelay: true },
        ),
    ],
  ] as const;

  it.each(processes)('the %s refuses %s', (_name, variable, load) => {
    expect(() => load({})).not.toThrow();
    expect(problems(() => load({ [variable]: owner }))).toContain(variable);
  });

  it('are tolerated in the local profile of a source build, as the API does', () => {
    const env = {
      ...RELAY_ENV,
      NODE_ENV: 'development',
      DEPLOYMENT_PROFILE: 'local',
      DATABASE_URL: owner,
      DATABASE_MIGRATION_URL: owner,
    };

    expect(() => loadRelayConfig(env)).not.toThrow();
  });
});

describe('the abandoned-upload sweeper', () => {
  const URL_OK = 'postgres://pm_attachment_sweeper:generated@db:5432/pm?sslmode=verify-full';
  const env = { ...BASE, ATTACHMENT_SWEEPER_DATABASE_URL: URL_OK };

  it('registers its password for the log before the configuration is checked', () => {
    const password = 'sweeper-only-pw@1';
    vi.stubEnv(
      'ATTACHMENT_SWEEPER_DATABASE_URL',
      `postgres://pm_attachment_sweeper:${encodeURIComponent(password)}@db:5432/pm?sslmode=verify-full`,
    );
    vi.stubEnv('ATTACHMENT_SWEEPER_BATCH_SIZE', '0');

    expect(() => loadSweeperConfigFromProcess()).toThrow(ConfigValidationError);

    expect(scrubString(`a ${password} b`)).toBe('a [redacted] b');
    vi.unstubAllEnvs();
  });

  it('refuses a password too short to be kept out of the log', () => {
    const url = 'postgres://pm_attachment_sweeper:abc@db:5432/pm?sslmode=verify-full';

    expect(
      problems(() => loadSweeperConfig({ ...env, ATTACHMENT_SWEEPER_DATABASE_URL: url })),
    ).toEqual(['ATTACHMENT_SWEEPER_DATABASE_URL']);
  });

  it('needs only its own login: no API database, no object storage', () => {
    expect(loadSweeperConfig(env)).toMatchObject({
      database: { url: URL_OK },
      pendingMaxAgeSeconds: 86_400,
      batchSize: 100,
    });
  });

  it('knows which installation it is, for its log lines (L-059)', () => {
    expect(loadSweeperConfig(env)).toMatchObject({
      client: TEST_INSTALLATION.CLIENT_NAME,
      version: TEST_INSTALLATION.APP_VERSION,
      commit: TEST_INSTALLATION.APP_COMMIT,
    });
  });

  it.each(['CLIENT_NAME', 'APP_VERSION', 'APP_COMMIT'])('needs %s in production', (variable) => {
    expect(problems(() => loadSweeperConfig({ ...env, [variable]: undefined }))).toEqual([
      variable,
    ]);
  });

  it('reads its tuning', () => {
    expect(
      loadSweeperConfig({
        ...env,
        ATTACHMENT_SWEEPER_BATCH_SIZE: '25',
        ATTACHMENT_PENDING_MAX_AGE_SECONDS: '3600',
      }),
    ).toMatchObject({ pendingMaxAgeSeconds: 3600, batchSize: 25 });
  });

  it.each([
    ['ATTACHMENT_PENDING_MAX_AGE_SECONDS', '599'],
    ['ATTACHMENT_SWEEPER_BATCH_SIZE', '0'],
    ['ATTACHMENT_SWEEPER_BATCH_SIZE', '1001'],
    ['ATTACHMENT_SWEEPER_DATABASE_URL', 'mysql://x'],
  ])('rejects %s=%j', (variable, value) => {
    expect(problems(() => loadSweeperConfig({ ...env, [variable]: value }))).toContain(variable);
  });

  it('requires its login', () => {
    expect(problems(() => loadSweeperConfig(BASE))).toEqual(['ATTACHMENT_SWEEPER_DATABASE_URL']);
  });

  it.each<[string, Record<string, string>]>([
    ['is told to delete with no store', { ATTACHMENT_ORPHAN_SWEEP: 'delete' }],
    ['has only half a store', { S3_BUCKET: 'pm-files' }],
  ])('refuses to start when it %s', (_what, settings) => {
    expect(problems(() => loadSweeperConfig({ ...env, ...settings }))).toContain(
      'S3_ACCESS_KEY_ID',
    );
  });

  it.each([
    ['the migration owner', 'postgres://pm_migrator:real-password@db:5432/pm?sslmode=verify-full'],
    [
      'a development password',
      'postgres://pm_attachment_sweeper:pm_attachment_sweeper_dev@db:5432/pm?sslmode=verify-full',
    ],
  ])('refuses %s in production', (_name, url) => {
    expect(
      problems(() => loadSweeperConfig({ ...env, ATTACHMENT_SWEEPER_DATABASE_URL: url })),
    ).toEqual(['ATTACHMENT_SWEEPER_DATABASE_URL']);
  });
});

describe('the reading of scans by the worker', () => {
  const program = (env: Record<string, string>) =>
    loadWorkerConfig({ ...WORKER_ENV, ...env }, { withRelay: false }).tesseractPath;

  it('is on only where the installation asks for it', () => {
    expect(program({})).toBeNull();
    expect(program({ DOCUMENT_OCR_ENABLED: 'true' })).toBe('/usr/bin/tesseract');
  });

  it('refuses a program that is not named by its full path', () => {
    expect(() => program({ DOCUMENT_OCR_ENABLED: 'true', TESSERACT_PATH: 'tesseract' })).toThrow();
  });
});

describe('the drawing converter of the worker', () => {
  const python = (env: Record<string, string>) =>
    loadWorkerConfig({ ...WORKER_ENV, ...env }, { withRelay: false }).drawingConverterPython;

  it('is used only where drawings are converted', () => {
    expect(python({})).toBeNull();
    expect(python({ DRAWING_CONVERSION_ENABLED: 'true' })).toBe('/opt/pm-cad/bin/python');
  });
});
