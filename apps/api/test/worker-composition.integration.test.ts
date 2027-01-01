import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadWorkerConfig } from '../src/config/process-config.js';
import type { DeferredDatabase } from '../src/platform/database/deferred-database.js';
import type { ConsumerDefinition } from '../src/platform/events/consumers/define-consumer.js';
import { registeredConsumers } from '../src/platform/events/registered-consumers.js';
import { startWorker } from '../src/processes/run-process.js';
import {
  type PostgresFixture,
  startPostgres,
  startValkey,
  type ValkeyFixture,
} from './support/infrastructure.js';
import { TEST_INSTALLATION } from './support/installation-identity.js';

/** The worker as its entry point composes it: the consumers can use the database it opened. */
let postgres: PostgresFixture;
let valkey: ValkeyFixture;

beforeAll(async () => {
  [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
});

afterAll(async () => {
  await Promise.all([postgres.stop(), valkey.stop()]);
});

const workerConfig = (extra: Record<string, string> = {}) => {
  const { publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'der' },
    publicKeyEncoding: { type: 'spki', format: 'der' },
  });
  return loadWorkerConfig(
    {
      NODE_ENV: 'test',
      DEPLOYMENT_PROFILE: 'local',
      ...TEST_INSTALLATION,
      TELEMETRY_MODE: 'off',
      LOG_LEVEL: 'silent',
      VALKEY_URL: valkey.url,
      DATABASE_URL: postgres.urlFor('pm_app'),
      EVENTS_WORKER_HEALTH_PORT: '0',
      EVENTS_VERIFY_PUBLIC_KEYS: `k1:${publicKey.toString('base64')}`,
      HOST: '127.0.0.1',
      ...extra,
    },
    { withRelay: false },
  );
};

describe('the worker composition', () => {
  it('binds the deferred database before any delivery can ask for it', async () => {
    const config = workerConfig();
    let held: DeferredDatabase | undefined;
    let consumers: readonly ConsumerDefinition[] = [];

    const worker = await startWorker(config, (logger, switches, database, documents) => {
      held = database;
      consumers = registeredConsumers(logger, switches, database, documents);
      return consumers;
    });

    try {
      expect(held?.isBound()).toBe(true);
      expect(consumers.some((c) => c.kind === 'transactional' && c.lateBound === held)).toBe(true);
    } finally {
      await worker.stop();
    }
  });

  it('starts with half-set mail settings and says so on its readiness', async () => {
    const worker = await startWorker(
      workerConfig({ MAIL_SMTP_HOST: 'mail.example.com' }),
      (logger, switches, database, documents) =>
        registeredConsumers(logger, switches, database, documents),
    );
    try {
      const ready = await fetch(`http://127.0.0.1:${String(worker.healthPort)}/readyz`);
      expect(ready.status).toBe(503);
      expect(await ready.json()).toMatchObject({ checks: { mail: 'down', database: 'up' } });
    } finally {
      await worker.stop();
    }
  });
});
