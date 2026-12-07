import type { PinoLogger } from 'nestjs-pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../config/index.js';
import { createStub } from '../../../test/support/create-stub.js';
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
