import type { PinoLogger } from 'nestjs-pino';
import { createStub } from '../../../test/support/create-stub.js';
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { NUMBERING_ERROR_REASONS, NumberingError } from './numbering.errors.js';
import { NumberingService } from './numbering.service.js';

const PROJECT_ID = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';

interface Row {
  project_found: boolean | null;
  code: string | null;
  value: string | number | null;
}

/**
 * A transaction that first answers the scope check with the bound project (`boundProject`, null
 * for none) and then the allocation statement with `row`, and records what it was asked.
 */
function setup(row: Row | undefined, boundProject: string | null = PROJECT_ID) {
  const execute = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ project_id: boundProject }] })
    .mockResolvedValue({ rows: row === undefined ? [] : [row] });
  const tx = createStub<TenantTransaction>({ execute });
  const debug = vi.fn();
  const service = new NumberingService(createStub<Pick<PinoLogger, 'debug'>>({ debug }));
  return { service, tx, execute, debug };
}

const failure = async (promise: Promise<unknown>): Promise<NumberingError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof NumberingError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected the allocation to fail');
};

describe('NumberingService.allocateNumber', () => {
  it('returns the value and the formatted number of the allocated row', async () => {
    const { service, tx } = setup({ project_found: true, code: 'DXB123', value: '42' });

    const number = await service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'WIR' });

    expect(number).toEqual({ value: 42, formatted: 'WIR-DXB123-0042' });
  });

  it('checks the scope first, reads the pattern, then allocates and registers, with the project id and series bound, not interpolated', async () => {
    const { service, tx, execute } = setup({ project_found: true, code: 'DXB123', value: 1 });

    await service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'NCR' });

    expect(execute).toHaveBeenCalledTimes(4);
    const { queryChunks } = execute.mock.calls[2]?.[0] as {
      queryChunks: ({ value: string[] } | string)[];
    };
    // Drizzle keeps SQL text as `{ value: string[] }` chunks and bound parameters as bare values.
    const text = queryChunks
      .flatMap((chunk) => (typeof chunk === 'string' ? [] : chunk.value))
      .join('');
    const parameters = queryChunks.filter((chunk): chunk is string => typeof chunk === 'string');
    expect(text).toContain('record_number_counter');
    expect(text).toContain('on conflict');
    expect(text).not.toContain('NCR');
    expect(text).not.toContain(PROJECT_ID);
    expect(parameters).toEqual(['NCR', '', PROJECT_ID]);
  });

  it('refuses a transaction with no project bound (withTenant) before the counter is touched', async () => {
    const { service, tx, execute } = setup(undefined, null);

    const error = await failure(
      service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'WIR' }),
    );

    expect(error.reason).toBe(NUMBERING_ERROR_REASONS.scopeMismatch);
    expect(error.status).toBe(500);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('refuses a transaction scoped to a different project before the counter is touched', async () => {
    const { service, tx, execute } = setup(undefined, 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2');

    const error = await failure(
      service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'WIR' }),
    );

    expect(error.reason).toBe(NUMBERING_ERROR_REASONS.scopeMismatch);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('accepts the bound project whatever the letter case of the id', async () => {
    const { service, tx } = setup(
      { project_found: true, code: 'DXB123', value: 1 },
      PROJECT_ID.toUpperCase(),
    );

    await expect(
      service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'WIR' }),
    ).resolves.toMatchObject({ value: 1 });
  });

  it('refuses an invalid series before touching the database', async () => {
    const { service, tx, execute } = setup(undefined);

    const error = await failure(service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'w' }));

    expect(error.reason).toBe(NUMBERING_ERROR_REASONS.invalidInput);
    expect(error.status).toBe(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it('refuses a project id that is not a UUID before touching the database', async () => {
    const { service, tx, execute } = setup(undefined);

    const error = await failure(service.allocateNumber(tx, { projectId: 'nope', series: 'WIR' }));

    expect(error.reason).toBe(NUMBERING_ERROR_REASONS.invalidInput);
    expect(execute).not.toHaveBeenCalled();
  });

  it('reports an unknown or hidden project as 404 NOT_FOUND', async () => {
    const { service, tx } = setup({ project_found: null, code: null, value: null });

    const error = await failure(
      service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'WIR' }),
    );

    expect(error.reason).toBe(NUMBERING_ERROR_REASONS.projectNotFound);
    expect(error.status).toBe(404);
    expect(error.code).toBe('NOT_FOUND');
  });

  it('reports a project without a code as 422 and does not hand out a number', async () => {
    const { service, tx } = setup({ project_found: true, code: null, value: null });

    const error = await failure(
      service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'WIR' }),
    );

    expect(error.reason).toBe(NUMBERING_ERROR_REASONS.projectCodeMissing);
    expect(error.status).toBe(422);
    expect(error.code).toBe('PROJECT_CODE_MISSING');
  });

  it('fails closed on an impossible row instead of formatting a malformed number', async () => {
    const malformed: Row[] = [
      { project_found: true, code: 'dxb', value: 1 },
      { project_found: true, code: 'DXB123', value: 0 },
      { project_found: true, code: 'DXB123', value: 'not a number' },
    ];
    for (const row of malformed) {
      const { service, tx } = setup(row);

      const error = await failure(
        service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'WIR' }),
      );

      expect(error.reason).toBe(NUMBERING_ERROR_REASONS.storageInvariant);
      expect(error.status).toBe(500);
    }
  });

  it('fails when the statement returns no row at all', async () => {
    const { service, tx } = setup(undefined);

    const error = await failure(
      service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'WIR' }),
    );

    expect(error.reason).toBe(NUMBERING_ERROR_REASONS.projectNotFound);
  });

  it('logs identifiers only at debug level', async () => {
    const { service, tx, debug } = setup({ project_found: true, code: 'DXB123', value: 7 });

    await service.allocateNumber(tx, { projectId: PROJECT_ID, series: 'WIR' });

    expect(debug).toHaveBeenCalledTimes(1);
    expect(debug).toHaveBeenCalledWith(
      { series: 'WIR', projectId: PROJECT_ID, value: 7 },
      'Record number allocated',
    );
  });

  it('propagates a database error unchanged so the caller rolls back', async () => {
    const boom = new Error('connection lost');
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ project_id: PROJECT_ID }] })
      .mockRejectedValue(boom);
    const service = new NumberingService(createStub<Pick<PinoLogger, 'debug'>>({ debug: vi.fn() }));

    await expect(
      service.allocateNumber(createStub<TenantTransaction>({ execute }), {
        projectId: PROJECT_ID,
        series: 'WIR',
      }),
    ).rejects.toBe(boom);
  });
});
