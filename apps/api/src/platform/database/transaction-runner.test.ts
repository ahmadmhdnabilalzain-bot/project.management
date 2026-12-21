import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { createDatabaseClient } from './transaction-runner.js';

/** A one-connection pool whose statements answer as `answer` says. */
function setup(answer: (statement: string) => unknown) {
  const release = vi.fn();
  const statements: string[] = [];
  const query = vi.fn((config: { text: string }) => {
    statements.push(config.text);
    const result = answer(config.text);
    return result instanceof Error
      ? Promise.reject(result)
      : Promise.resolve(result ?? { command: config.text.toUpperCase(), rows: [] });
  });
  const pool = createStub<pg.Pool>({
    connect: vi.fn(() => Promise.resolve({ query, release })),
  });
  const logger = { warn: vi.fn(), error: vi.fn() };
  const database = createDatabaseClient(pool, logger);
  return { database, logger, release, statements };
}

const failure = (message: string, code?: string): Error =>
  Object.assign(new Error(message), code === undefined ? {} : { code });

describe('runTransaction', () => {
  it('keeps the connection only after a confirmed commit', async () => {
    const { database, release, statements } = setup(() => undefined);

    await database.transaction(() => Promise.resolve());

    expect(statements).toEqual(['begin', 'commit']);
    expect(release.mock.calls).toEqual([[]]);
  });

  it('keeps the connection after a confirmed rollback and rethrows the error', async () => {
    const { database, release } = setup(() => undefined);
    const original = new Error('domain failure');

    await expect(database.transaction(() => Promise.reject(original))).rejects.toBe(original);

    expect(release.mock.calls).toEqual([[]]);
  });

  it('gives the caller the original error and logs the SQLSTATE when rollback fails', async () => {
    const { database, logger, release } = setup((statement) =>
      statement === 'rollback' ? failure('server is shutting down', '57P01') : undefined,
    );
    const original = new Error('domain failure');

    await expect(database.transaction(() => Promise.reject(original))).rejects.toBe(original);

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ sqlState: '57P01' }),
      'Transaction rollback failed',
    );
    expect(release).toHaveBeenCalledWith(true);
  });

  it.each(['begin', 'commit'])('destroys the connection when %s fails', async (failing) => {
    const { database, release } = setup((statement) =>
      statement === failing ? failure('connection lost', '08006') : undefined,
    );

    await expect(database.transaction(() => Promise.resolve())).rejects.toMatchObject({
      query: failing,
      cause: { code: '08006' },
    });

    expect(release).toHaveBeenCalledWith(true);
  });

  it('sends nothing more after a read timeout, not even a rollback', async () => {
    const { database, release, statements } = setup((statement) =>
      statement === 'select 1' ? failure('Query read timeout') : undefined,
    );

    await expect(database.transaction((tx) => tx.execute(sql`select 1`))).rejects.toMatchObject({
      query: 'select 1',
    });

    expect(statements).toEqual(['begin', 'select 1']);
    expect(release).toHaveBeenCalledWith(true);
  });

  it('rejects with a named error, and warns, when the server answers COMMIT with a rollback', async () => {
    const { database, logger, release } = setup((statement) =>
      statement === 'commit' ? { command: 'ROLLBACK', rows: [] } : undefined,
    );

    await expect(database.transaction(() => Promise.resolve('saved'))).rejects.toMatchObject({
      name: 'TransactionRolledBackError',
      code: 'TRANSACTION_ROLLED_BACK',
    });

    // The server answered, so the connection is in a known state and stays in the pool.
    expect(release.mock.calls).toEqual([[]]);
    expect(logger.warn).toHaveBeenCalledWith(
      { answer: 'ROLLBACK' },
      'COMMIT rolled the transaction back',
    );
  });

  it('names the first failed statement as the cause of a rolled-back COMMIT', async () => {
    const first = failure('division by zero', '22012');
    const { database } = setup((statement) => {
      if (statement === 'select 1') return first;
      if (statement === 'select 2') return failure('transaction is aborted', '25P02');
      return statement === 'commit' ? { command: 'ROLLBACK', rows: [] } : undefined;
    });

    const attempt = database.transaction(async (tx) => {
      await tx.execute(sql`select 1`).catch(() => undefined);
      await tx.execute(sql`select 2`).catch(() => undefined);
    });

    await expect(attempt).rejects.toMatchObject({ query: 'select 1' });
    await expect(attempt).rejects.toHaveProperty('cause', first);
  });

  it('forgets a failure that a savepoint rollback undid', async () => {
    const later = failure('division by zero', '22012');
    const { database } = setup((statement) => {
      if (statement === 'select 1') return failure('undone', '23505');
      if (statement === 'select 2') return later;
      return statement === 'commit' ? { command: 'ROLLBACK', rows: [] } : undefined;
    });

    const attempt = database.transaction(async (tx) => {
      await tx.transaction((savepoint) => savepoint.execute(sql`select 1`)).catch(() => undefined);
      await tx.execute(sql`select 2`).catch(() => undefined);
    });

    await expect(attempt).rejects.toHaveProperty('cause', later);
  });
});
