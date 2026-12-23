import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadWorkerConfig, type WorkerConfig } from '../config/process-config.js';
import { deferredDatabase } from '../platform/database/deferred-database.js';
import type { DeferredDocumentJobs } from '../platform/documents/jobs/deferred-document-jobs.js';
import type { ConsumerDefinition } from '../platform/events/consumers/define-consumer.js';
import { switchesWithOff } from '../../test/support/module-switches.js';
import { startWorker } from './run-process.js';
import { startWorkerProcess } from './worker-process.js';

describe('startWorkerProcess', () => {
  // The pool check comes before any connection, so this needs no database or queue.
  it('refuses a pool the consumers could fill, before it connects to anything', async () => {
    const config = {
      database: { poolMax: 2 },
      moduleSwitches: switchesWithOff(),
    } as WorkerConfig;
    const consumer = {
      name: 'a.one',
      module: 'notifications',
      concurrency: 2,
      needsSecondConnection: true,
    } as ConsumerDefinition;
    await expect(startWorkerProcess(config, [consumer])).rejects.toThrow(/DATABASE_POOL_MAX/);
  });

  it('refuses a consumer whose database it would not bind, before it connects', async () => {
    const config = { database: { poolMax: 8 }, moduleSwitches: switchesWithOff() } as WorkerConfig;
    const consumer = {
      kind: 'transactional',
      name: 'a.two',
      module: 'notifications',
      concurrency: 1,
      needsSecondConnection: false,
      lateBound: deferredDatabase(),
    } as unknown as ConsumerDefinition;

    await expect(startWorkerProcess(config, [consumer])).rejects.toThrow(/does not bind/);
    await expect(
      startWorkerProcess(config, [consumer], { database: deferredDatabase() }),
    ).rejects.toThrow(/does not bind/);
  });
});

describe('the document jobs of a worker', () => {
  const publicKey = generateKeyPairSync('ed25519').publicKey.export({
    type: 'spki',
    format: 'der',
  });
  // The storage is bound before the first connection is used, so a closed port is enough here.
  it('get the storage of their identity and the upload limit', async () => {
    const config = loadWorkerConfig(
      {
        NODE_ENV: 'test',
        DEPLOYMENT_PROFILE: 'local',
        TELEMETRY_MODE: 'off',
        DATABASE_URL: 'postgres://pm_app:pm_app_dev@127.0.0.1:1/pm',
        VALKEY_URL: 'redis://127.0.0.1:1',
        EVENTS_VERIFY_PUBLIC_KEYS: `k1:${publicKey.toString('base64')}`,
        ATTACHMENT_ORPHAN_SWEEP: 'off',
        ATTACHMENT_MAX_SIZE_BYTES: '1234',
        S3_REGION: 'auto',
        S3_BUCKET: 'files',
        S3_DOCUMENT_ACCESS_KEY_ID: 'documents',
        S3_DOCUMENT_SECRET_ACCESS_KEY: 'documents-test-value',
      },
      { withRelay: false },
    );
    let jobs: DeferredDocumentJobs | undefined;

    await expect(
      startWorker(config, (_logger, _switches, _database, documents) => {
        jobs = documents;
        return [];
      }),
    ).rejects.toThrow();

    expect(jobs?.maxSourceBytes).toBe(1234);
  });
});
