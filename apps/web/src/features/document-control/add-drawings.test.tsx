import {
  completeAttachmentRoute,
  createAttachmentRoute,
  createDrawingRoute,
  createRevisionRoute,
  getDrawingOptionsRoute,
  listDrawingsRoute,
  type RouteContract,
} from '@pm/contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import type * as Transfer from '../../api/upload-transfer';
import { sendFile, UploadFailedError } from '../../api/upload-transfer';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { drawing, revision } from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';

// What a title block says is offered beside the form; reading it has tests of its own.
const titleBlock = vi.hoisted(() => vi.fn(() => Promise.resolve(null as unknown)));
vi.mock('./title-block/read', () => ({ readTitleBlock: titleBlock }));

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

function fakeServer(options: { dxf?: boolean; file?: object; register?: object[] } = {}) {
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
        return ok({ data: options.register ?? [], page: { limit: 50, nextCursor: null } });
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
  await acceptFileNames();
}

/** A title is never taken from a file name by itself: the person presses for it. */
async function acceptFileNames() {
  for (const button of screen.queryAllByRole('button', { name: /^Use the file name/ })) {
    await userEvent.click(button);
  }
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

  const names = (server: ReturnType<typeof fakeServer>) =>
    server.calls
      .filter(([operation]) => operation === createAttachmentRoute.operationId)
      .map(([, call]) => (call.body as { filename: string }).filename);
  const send = () => userEvent.click(screen.getByRole('button', { name: 'Upload 1 drawing' }));
  const uploaded = () => screen.findByRole('link', { name: 'Open the drawing' });

  it('sends a corrected file chosen after its drawing was uploaded, to the same drawing', async () => {
    const server = fakeServer();
    await open(server);
    await userEvent.upload(await pick(), pdf);
    await fill();
    await send();
    await uploaded();
    expect(screen.queryByRole('button', { name: /^Upload/ })).not.toBeInTheDocument();

    await userEvent.upload(await pick(), new File(['%PDF corrected'], 'A-101.pdf'));
    await send();

    await uploaded();
    expect(names(server)).toEqual(['A-101.pdf', 'A-101.pdf']);
    expect(server.count(createDrawingRoute)).toBe(1);
    expect(server.count(createRevisionRoute)).toBe(1);
  });

  it('sends the PDF again after a DXF added later, so that the PDF stays the newest', async () => {
    const server = fakeServer();
    await open(server);
    await userEvent.upload(await pick(), pdf);
    await fill();
    await send();
    await uploaded();

    await userEvent.upload(await pick(), dxf);
    await send();

    await uploaded();
    expect(names(server)).toEqual(['A-101.pdf', 'A-101.dxf', 'A-101.pdf']);
  });

  it('takes a chosen file off again, and takes the same file once', async () => {
    const server = fakeServer();
    await open(server);
    await userEvent.upload(await pick(), [pdf, dxf]);
    await userEvent.upload(await pick(), pdf);

    await userEvent.click(screen.getByRole('button', { name: 'Remove A-101.dxf' }));
    await fill();
    await send();

    await uploaded();
    expect(names(server)).toEqual(['A-101.pdf']);
    // What has been sent is on the drawing, and is not taken off from here.
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
  });

  it('takes a refused file off the list', async () => {
    await open(fakeServer());
    await userEvent.upload(await pick(), new File(['x'], 'B.dwg'), { applyAccept: false });

    await userEvent.click(screen.getByRole('button', { name: 'Remove B.dwg' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  const block = (values: object) => ({ values, from: ['dxf'], paper: 'A1' });

  it('sends nothing until the person has given or confirmed the title', async () => {
    const server = fakeServer();
    await open(server);
    await userEvent.upload(await pick(), [pdf]);
    await userEvent.selectOptions(screen.getByLabelText('Discipline'), 'architecture');
    await userEvent.selectOptions(screen.getByLabelText('Kind of drawing'), 'shop_drawing');
    expect(screen.getByLabelText('Title')).toHaveValue('');

    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 drawing' }));
    expect(server.count(createDrawingRoute)).toBe(0);
    expect(screen.getByLabelText('Title')).toHaveAttribute('aria-invalid', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Use the file name: A-101' }));
    expect(screen.getByLabelText('Title')).toHaveValue('A-101');
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 drawing' }));
    expect(await screen.findByRole('link', { name: 'Open the drawing' })).toBeInTheDocument();
    expect(server.count(createDrawingRoute)).toBe(1);
  });

  it('offers the title of the title block, and takes it over only on a press', async () => {
    titleBlock.mockResolvedValueOnce(
      block({ title: 'LEVEL 5 PLAN', revision: 'B', scale: '1:50' }),
    );
    await open(fakeServer());
    await userEvent.upload(await pick(), pdf);

    const offer = await screen.findByRole('button', { name: 'Use as title' });
    expect(screen.getByLabelText('Title')).toHaveValue('');
    expect(screen.getByText('1:50')).toBeInTheDocument();
    expect(screen.getByText('A1')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(offer);

    expect(screen.getByLabelText('Title')).toHaveValue('LEVEL 5 PLAN');
    expect(screen.queryByRole('button', { name: 'Use as title' })).not.toBeInTheDocument();
  });

  it('shows what was read as text, never as markup', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    titleBlock.mockResolvedValueOnce(block({ title: hostile, scale: '<b>1:1</b>' }));
    await open(fakeServer());
    await userEvent.upload(await pick(), pdf);

    expect(await screen.findByText(hostile)).toBeInTheDocument();
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(screen.getByText('<b>1:1</b>')).toBeInTheDocument();
  });

  it('leaves a typed title alone', async () => {
    let answer: (value: unknown) => void = () => undefined;
    titleBlock.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await open(fakeServer());
    await userEvent.upload(await pick(), pdf);
    await userEvent.clear(screen.getByLabelText('Title'));
    await userEvent.type(screen.getByLabelText('Title'), 'My own words');

    answer(block({ title: 'LEVEL 5 PLAN' }));

    await screen.findByRole('button', { name: 'Use as title' });
    expect(screen.getByLabelText('Title')).toHaveValue('My own words');
  });

  it('says before sending that the number is already in the register', async () => {
    titleBlock.mockResolvedValueOnce(block({ number: drawing().ref.toLowerCase() }));
    await open(fakeServer({ register: [drawing()] }));
    await userEvent.upload(await pick(), pdf);

    expect(await screen.findByText(/already in the register/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: `Open ${drawing().ref}` })).toBeInTheDocument();
  });

  const revisionBody = (server: ReturnType<typeof fakeServer>) =>
    server.calls.find(([operation]) => operation === createRevisionRoute.operationId)?.[1].body;
  const read = () => block({ number: 'HV-220', revision: 'B' });

  it('saves nothing of the sheet that the person did not take', async () => {
    titleBlock.mockResolvedValueOnce(read());
    const server = fakeServer();
    await open(server);
    await userEvent.upload(await pick(), pdf);
    await screen.findByRole('button', { name: 'Use number and revision' });

    await fill();
    await send();
    await uploaded();

    expect(revisionBody(server)).toEqual({ reasonForIssue: 'First issue' });
  });

  it('saves the number and revision of the sheet once taken, as they stand then', async () => {
    titleBlock.mockResolvedValueOnce(read());
    const server = fakeServer();
    await open(server);
    await userEvent.upload(await pick(), pdf);

    await userEvent.click(await screen.findByRole('button', { name: 'Use number and revision' }));
    expect(screen.getByLabelText('Number on the sheet')).toHaveValue('HV-220');
    await userEvent.type(screen.getByLabelText('Number on the sheet'), '/7');
    await fill();
    await send();
    await uploaded();

    expect(revisionBody(server)).toEqual({
      reasonForIssue: 'First issue',
      sheetNumber: 'HV-220/7',
      sheetRevision: 'B',
    });
  });

  it('finds a drawing by the number on its sheet before a second one is made', async () => {
    titleBlock.mockResolvedValueOnce(block({ number: 'HV-220' }));
    await open(fakeServer({ register: [drawing({ sheetNumber: 'hv-220' })] }));
    await userEvent.upload(await pick(), pdf);

    expect(await screen.findByRole('link', { name: `Open ${drawing().ref}` })).toBeInTheDocument();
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

    await userEvent.upload(await pick(), [dxf, new File(['x'], 'B.png')], { applyAccept: false });

    expect(screen.getByRole('alert')).toHaveTextContent('A-101.dxf cannot be converted');
    expect(screen.getByRole('alert')).toHaveTextContent('B.png is not a PDF or DXF drawing');
  });

  it('asks for what is missing before anything is sent', async () => {
    const server = fakeServer();
    await open(server);
    await userEvent.upload(await pick(), pdf);

    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 drawing' }));

    // Discipline, kind and the title, which no file name fills in.
    await waitFor(() => {
      expect(screen.getAllByText('Fill this in')).toHaveLength(3);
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

describe('a drawing file dropped on the page', () => {
  const zone = async () => {
    const around = (await pick()).parentElement;
    if (!around) throw new Error('The picker stands alone.');
    return around;
  };
  const drop = (on: HTMLElement, files: File[]) => {
    fireEvent.dragOver(on, { dataTransfer: { files, types: ['Files'] } });
    fireEvent.drop(on, { dataTransfer: { files, types: ['Files'] } });
  };

  it('is taken as a chosen one, and after a DXF alone the page says its PDF is being made', async () => {
    await open(fakeServer());

    drop(await zone(), [dxf]);
    expect(screen.getByText('1 drawing')).toBeInTheDocument();
    await fill();
    await userEvent.click(screen.getByRole('button', { name: 'Upload 1 drawing' }));

    expect(await screen.findByText(/The PDF is being made/)).toBeInTheDocument();
  });

  it('is refused as DWG with what to save it as', async () => {
    await open(fakeServer());

    drop(await zone(), [new File(['AC10'], 'A-101.dwg')]);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A-101.dwg is a DWG file, which cannot be read. Save it as DXF or PDF in AutoCAD.',
    );
    expect(screen.queryByText('1 drawing')).not.toBeInTheDocument();
  });
});
