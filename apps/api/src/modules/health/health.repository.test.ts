import type { PinoLogger } from 'nestjs-pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../config/index.js';
import { createStub } from '../../../test/support/create-stub.js';
import type { KeyProof } from '../../platform/crypto/key-proof.js';
import type { TransitClient } from '../../platform/crypto/key-store/transit-client.js';
import type { Database } from '../../platform/database/database.js';
import { HealthRepository, ReadinessTimeoutError } from './health.repository.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local', // not production: no object storage needed here
  READINESS_TIMEOUT_MS: '2000',
});

function createRepository(ping: () => Promise<void>) {
  const logger = { error: vi.fn() };
  const repository = new HealthRepository(
    createStub<Database>({ ping }),
    config,
    createStub<PinoLogger>(logger),
    { sessions: null, personData: null },
    createStub<KeyProof>({}),
  );
  return { repository, logger };
}

describe('HealthRepository.checkDatabase', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports up when the ping succeeds', async () => {
    const { repository, logger } = createRepository(() => Promise.resolve());

    await expect(repository.checkDatabase()).resolves.toBe('up');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('reports down and logs the cause when the ping fails', async () => {
    const cause = new Error('connection refused');
    const { repository, logger } = createRepository(() => Promise.reject(cause));

    await expect(repository.checkDatabase()).resolves.toBe('down');
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: cause, dependency: 'database' }),
      'Readiness check failed',
    );
  });

  it('reports down within the readiness bound when the ping never resolves', async () => {
    const { repository, logger } = createRepository(() => new Promise<void>(() => undefined));

    const result = repository.checkDatabase();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(logger.error).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toBe('down');
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(ReadinessTimeoutError) as unknown }),
      'Readiness check failed',
    );
  });

  it('leaves no timer behind after a fast successful ping', async () => {
    const { repository } = createRepository(() => Promise.resolve());

    await repository.checkDatabase();

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('HealthRepository.checkKeyStore', () => {
  const proven = createStub<KeyProof>({ ensure: () => Promise.resolve() });
  const repositoryWith = (
    checkMasterKey: (() => Promise<number>) | null,
    keyProof: KeyProof = proven,
  ) => {
    const client = checkMasterKey === null ? null : createStub<TransitClient>({ checkMasterKey });
    return new HealthRepository(
      createStub<Database>({}),
      config,
      createStub<PinoLogger>({ error: vi.fn() }),
      { sessions: client, personData: null },
      keyProof,
    );
  };

  it('is absent where nothing uses the key store', async () => {
    await expect(repositoryWith(null).checkKeyStore()).resolves.toBeUndefined();
  });

  it('is up or down with the master key, and says nothing more', async () => {
    await expect(repositoryWith(() => Promise.resolve(1)).checkKeyStore()).resolves.toBe('up');
    const sealed = () => Promise.reject(new Error('sealed'));
    await expect(repositoryWith(sealed).checkKeyStore()).resolves.toBe('down');
  });

  it('is down while the keys are not proven to open the data', async () => {
    const unproven = createStub<KeyProof>({ ensure: () => Promise.reject(new Error('denied')) });
    const repository = repositoryWith(() => Promise.resolve(1), unproven);

    await expect(repository.checkKeyStore()).resolves.toBe('down');
  });

  it('is down when the person data token cannot use the signing mount', async () => {
    const client = createStub<TransitClient>({
      checkMasterKey: () => Promise.resolve(1),
      checkSigningMount: () => Promise.reject(new Error('denied')),
    });
    const repository = new HealthRepository(
      createStub<Database>({}),
      config,
      createStub<PinoLogger>({ error: vi.fn() }),
      { sessions: null, personData: client },
      proven,
    );

    await expect(repository.checkKeyStore()).resolves.toBe('down');
  });
});
