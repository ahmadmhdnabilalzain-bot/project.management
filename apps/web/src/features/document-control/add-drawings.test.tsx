import {
  completeAttachmentRoute,
  createAttachmentRoute,
  createDrawingRoute,
  createRevisionRoute,
  getDrawingOptionsRoute,
  listDrawingsRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import type * as Transfer from '../../api/upload-transfer';
import { sendFile, UploadFailedError } from '../../api/upload-transfer';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { drawing, revision } from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';

vi.mock('../../api/upload-transfer', async (load) => ({
  ...(await load<typeof Transfer>()),
  sendFile: vi.fn(() => Promise.resolve()),
  sha256Of: () => Promise.resolve('ab'.repeat(32)),
}));

const base = `/projects/${TEST_PROJECT.projectId}/document-control/add`;
const ID = '0190c7a1-0000-7000-8000-00000000aa01';

const stored = (changes: object = {}) => ({
  id: ID,
  projectId: TEST_PROJECT.projectId,
  recordType: 'drawing_revision',
  recordId: ID,
  filename: 'A-101.pdf',
  contentType: 'application/pdf',
  sizeBytes: 1,
  status: 'clean',
  refusalReason: null,
  createdAt: '2026-12-23T08:00:00.000Z',
  ...changes,
});

function fakeServer(options: { dxf?: boolean; file?: object } = {}) {
  const calls: [string, CallOptions][] = [];
  const call = vi.fn((route: RouteContract, callOptions: CallOptions = {}) => {
    calls.push([route.operationId, callOptions]);
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    switch (route.operationId) {
      case getDrawingOptionsRoute.operationId:
        return ok({
          drawingTypes: ['shop_drawing', 'as_built'],
          locations: [{ id: ID, code: 'L1', nameEn: 'Level 1', nameAr: null, path: '/T/L1' }],
          recipients: [],
          acceptsDxf: options.dxf ?? true,
        });
      case listDrawingsRoute.operationId:
        return ok({ data: [], page: { limit: 50, nextCursor: null } });
      case createDrawingRoute.operationId:
        return ok(drawing(), 201);
      case createRevisionRoute.operationId:
        return ok(revision(), 201);
      case createAttachmentRoute.operationId:
        return ok(
          {
            attachment: stored({ status: 'pending_upload' }),
            upload: { method: 'PUT', url: 'https://files.example/put', headers: {} },
          },
          201,
        );
      case completeAttachmentRoute.operationId:
        return ok(stored(options.file));
      default:
        return Promise.reject(new Error(`Not faked: ${route.operationId}`));
    }
  });
  const count = (route: RouteContract) =>
    calls.filter(([operation]) => operation === route.operationId).length;
  return { client: { call } as unknown as ApiClient, calls, count };
}

const open = async (server: ReturnType<typeof fakeServer>, permissions = ['drawing:create']) =>
  renderApp({
    path: base,
    apiClient: server.client,
    permissions: ['drawing:view', ...permissions],
  });

const pick = () => screen.findByLabelText('Choose files', {}, { timeout: 5000 });
const pdf = new File(['%PDF'], 'A-101.pdf', { type: 'application/pdf' });
const dxf = new File(['0'], 'A-101.dxf');

async function fill() {
  await userEvent.selectOptions(screen.getByLabelText('Discipline'), 'architecture');
  await userEvent.selectOptions(screen.getByLabelText('Kind of drawing'), 'shop_drawing');
}

describe('adding drawings', () => {
  it('registers one drawing for a PDF and a DXF of one name, the DXF sent first', async () => {
    const server = fakeServer();
    await open(server);

    await userEvent.upload(await pick(), [pdf, dxf]);
    expect(screen.getByText('1 drawing')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 drawing' }));

    expect(await screen.findByRole('link', { name: 'Open the drawing' })).toBeInTheDocument();
    expect(server.count(createDrawingRoute)).toBe(1);
    const sent = server.calls
      .filter(([operation]) => operation === createAttachmentRoute.operationId)
      .map(([, call]) => call.body as { filename: string; contentType: string });
    expect(sent.map((body) => [body.filename, body.contentType])).toEqual([
      ['A-101.dxf', 'image/vnd.dxf'],
      ['A-101.pdf', 'application/pdf'],
    ]);
  });

  it('goes on where a broken send stopped, and registers nothing twice', async () => {
    const server = fakeServer();
    vi.mocked(sendFile).mockRejectedValueOnce(new UploadFailedError(0));
    await open(server);
    await userEvent.upload(await pick(), pdf);
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 drawing' }));

    await userEvent.click(await screen.findByRole('button', { name: /try again/i }));

    expect(await screen.findByRole('link', { name: 'Open the drawing' })).toBeInTheDocument();
    expect(server.count(createDrawingRoute)).toBe(1);
    expect(server.count(createRevisionRoute)).toBe(1);
    const keys = server.calls
      .filter(([operation]) => operation === createAttachmentRoute.operationId)
      .map(([, call]) => call.idempotencyKey);
    expect(new Set(keys).size).toBe(1);
  });

  it('says why a file was refused', async () => {
    await open(fakeServer({ file: { status: 'quarantined', refusalReason: 'encrypted' } }));
    await userEvent.upload(await pick(), pdf);
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 drawing' }));

    expect(await screen.findByText(/password protected/)).toBeInTheDocument();
  });

  it('names a file it does not take, and a DXF where none are converted', async () => {
    await open(fakeServer({ dxf: false }));

    await userEvent.upload(await pick(), [dxf, new File(['x'], 'B.dwg')], { applyAccept: false });

    expect(screen.getByRole('alert')).toHaveTextContent('A-101.dxf cannot be converted');
    expect(screen.getByRole('alert')).toHaveTextContent('B.dwg is not a PDF or DXF drawing');
  });

  it('asks for what is missing before anything is sent', async () => {
    const server = fakeServer();
    await open(server);
    await userEvent.upload(await pick(), pdf);

    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 drawing' }));

    await waitFor(() => {
      expect(screen.getAllByText('Fill this in')).toHaveLength(2);
    });
    expect(server.count(createDrawingRoute)).toBe(0);
  });

  it('is no page for a person who may not register drawings', async () => {
    const server = fakeServer();
    await open(server, []);

    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
    expect(server.count(getDrawingOptionsRoute)).toBe(0);
  });
});
