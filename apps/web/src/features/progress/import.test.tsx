import {
  commitBaselineImportRoute,
  completeAttachmentRoute,
  createAttachmentRoute,
  createBaselineImportRoute,
  listAttachmentsRoute,
  validateBaselineImportRoute,
  type BaselineImport,
  type RouteContract,
} from '@pm/contracts';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CallOptions } from '../../api/client';
import type * as UploadTransfer from '../../api/upload-transfer';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-ids';
import { renderApp } from '../../test/render-app';

vi.mock('../../api/upload-transfer', async (original) => ({
  ...(await original<typeof UploadTransfer>()),
  sendFile: vi.fn(() => Promise.resolve()),
  sha256Of: vi.fn(() => Promise.resolve('a'.repeat(64))),
}));
// The scanner answers on a later read; the test does not wait in real time for it.
vi.mock('./scan-wait', () => ({ SCAN_POLL_MS: 0, SCAN_POLLS: 3 }));

const path = `/projects/${TEST_PROJECT.projectId}/progress/import`;
const id = (n: number) => `0190c7a1-0000-7000-8000-0000000c${String(n).padStart(4, '0')}`;

const imported = (over: Partial<BaselineImport> = {}): BaselineImport => ({
  id: id(1),
  kind: 'programme',
  status: 'valid',
  report: { rowCount: 12, ignoredColumns: ['Budgeted Cost'], errors: [], warnings: [] },
  baselineId: null,
  weightSetId: null,
  rowVersion: 2,
  ...over,
});

function server({ checked = imported(), scan = 'clean', lostSaves = 0 } = {}) {
  let lost = lostSaves;
  const call = vi.fn((route: RouteContract, _options: CallOptions = {}): Promise<unknown> => {
    switch (route.operationId) {
      case createBaselineImportRoute.operationId:
        return Promise.resolve({
          status: 201,
          data: imported({ status: 'awaiting_file', report: null }),
        });
      case createAttachmentRoute.operationId:
        return Promise.resolve({
          status: 201,
          data: {
            attachment: { id: id(2) },
            upload: { url: 'https://storage.invalid/x', headers: {} },
          },
        });
      case completeAttachmentRoute.operationId:
        return Promise.resolve({ status: 200, data: { id: id(2), status: 'quarantined' } });
      case listAttachmentsRoute.operationId:
        return Promise.resolve({
          status: 200,
          data: { items: [{ id: id(2), status: scan }] },
        });
      case validateBaselineImportRoute.operationId:
        return Promise.resolve({ status: 200, data: checked });
      case commitBaselineImportRoute.operationId:
        if (lost > 0) {
          lost -= 1;
          return Promise.reject(new Error('The answer never arrived.'));
        }
        return Promise.resolve({ status: 200, data: imported({ status: 'committed' }) });
      default:
        return Promise.reject(new Error(`Unexpected ${route.operationId}`));
    }
  });
  const file = () => Promise.reject(new Error('This page prints nothing.'));
  return { call, client: { call: call as never, file } };
}

const open = async (options: Parameters<typeof server>[0] = {}) => {
  const api = server(options);
  await renderApp({
    path,
    permissions: ['progress:view', 'schedule:import'],
    apiClient: api.client,
  });
  return api;
};

const csv = () => new File(['wbs_code\n'], 'programme.csv', { type: 'text/csv' });
const check = async () => {
  await userEvent.upload(await screen.findByLabelText('Choose a CSV file'), csv());
  await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));
};
const called = (api: ReturnType<typeof server>, route: RouteContract) =>
  api.call.mock.calls.filter(([one]) => one.operationId === route.operationId).length;

describe('the baseline import page', () => {
  it('checks a file and saves it only when asked', async () => {
    const api = await open();

    await check();

    expect(await screen.findByText(/12 rows/)).toBeInTheDocument();
    expect(screen.getByText(/Budgeted Cost/)).toBeInTheDocument();
    expect(called(api, commitBaselineImportRoute)).toBe(0);
    expect(await seriousViolations()).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Save as a draft' }));

    expect(await screen.findByText(/Saved as a draft/)).toBeInTheDocument();
    expect(called(api, commitBaselineImportRoute)).toBe(1);
  });

  it('sends the same key when a save is repeated, so that it is done once', async () => {
    const api = await open({ lostSaves: 1 });
    await check();

    await userEvent.click(await screen.findByRole('button', { name: 'Save as a draft' }));
    expect(await screen.findByText('The file could not be saved.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save as a draft' }));
    expect(await screen.findByText(/Saved as a draft/)).toBeInTheDocument();

    const keys = api.call.mock.calls
      .filter(([route]) => route.operationId === commitBaselineImportRoute.operationId)
      .map(([, options]) => options?.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toEqual(expect.any(String));
    expect(keys[1]).toBe(keys[0]);
  });

  it('names each fault by line and column, and offers no save', async () => {
    await open({
      checked: imported({
        status: 'invalid',
        report: {
          rowCount: 12,
          ignoredColumns: [],
          errors: [{ line: 4, column: 'planned_start', code: 'DATE_INVALID' }],
          warnings: [],
        },
      }),
    });

    await check();

    const row = await screen.findByRole('row', { name: /planned_start/ });
    expect(row).toHaveTextContent('4');
    expect(row).toHaveTextContent('Not a date');
    expect(screen.queryByRole('button', { name: 'Save as a draft' })).toBeNull();
  });

  it('says so when the virus check refuses the file, and does not read it', async () => {
    const api = await open({ scan: 'infected' });

    await check();

    expect(await screen.findByRole('alert')).toHaveTextContent('The file could not be used.');
    expect(called(api, validateBaselineImportRoute)).toBe(0);
  });

  it('offers nothing to somebody who may not import', async () => {
    const api = server();
    await renderApp({ path, permissions: ['progress:view'], apiClient: api.client });

    expect(await screen.findByText(/Only the planners/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check the file' })).toBeNull();
    expect(api.call).not.toHaveBeenCalled();
  });
});
