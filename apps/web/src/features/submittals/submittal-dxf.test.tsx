import {
  confirmSubmittalDrawingRoute,
  createAttachmentRoute,
  downloadAttachmentRoute,
  updateSubmittalRoute,
  type AttachmentResponse,
  type RouteContract,
  type SubmittalDetail,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeSubmittals, submittal, type FakeSubmittals } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));
const titleBlock = vi.hoisted(() => vi.fn(() => Promise.resolve(null as unknown)));
vi.mock('../document-control/title-block/read', () => ({ readTitleBlock: titleBlock }));

const DXF = '0190c7a1-0000-7000-8000-00000000d0f1';
const PDF = '0190c7a1-0000-7000-8000-00000000d0f2';
const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${submittal().id}`;

type Drawing = NonNullable<SubmittalDetail['files'][number]['drawing']>;
const READY: Drawing = {
  status: 'ready',
  failureCode: null,
  problems: [{ kind: 'replaced-font', name: 'romans.shx', count: 1 }],
  fitted: false,
  confirmedAt: null,
  pdfAttachmentId: PDF,
  mayConfirm: true,
  mayDownloadSource: true,
};

const draft = (drawing: Drawing | undefined) =>
  submittal({
    kind: 'shop_drawing',
    ref: null,
    state: 'draft',
    drawingRef: null,
    reviewSteps: [],
    actions: ['edit', 'submit'],
    files:
      drawing === undefined
        ? []
        : [
            {
              attachmentId: DXF,
              role: 'primary',
              copyState: drawing.status === 'ready' ? 'ready' : 'pending',
              copyFailureCode: null,
              drawing,
            },
          ],
  });

const stored = {
  id: DXF,
  projectId: TEST_PROJECT.projectId,
  recordType: 'submittal_revision',
  recordId: submittal().revisionId,
  filename: 'S-101.dxf',
  contentType: 'image/vnd.dxf',
  sizeBytes: 9,
  status: 'clean',
  refusalReason: null,
  createdAt: '2026-12-23T08:00:00.000Z',
} as AttachmentResponse;

async function open(server: FakeSubmittals) {
  const submittals = fakeSubmittals(server);
  await renderApp({
    path: RECORD,
    permissions: ['submittal:view', 'submittal:create'],
    apiClient: submittals.client,
  });
  const sent = (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { sent };
}

const panel = () => screen.findByRole('region', { name: 'Converted from DXF' }, { timeout: 5000 });

describe('a DXF on a submittal', () => {
  it('shows its PDF and is compared by a press, on the version that was read', async () => {
    const { sent } = await open({ records: [draft(READY)], files: [stored] });
    const box = await panel();

    expect(box).toHaveTextContent('romans.shx');
    // Not called ready while the two have still to be compared.
    expect(screen.getByText('To be compared')).toBeInTheDocument();
    expect(box).toHaveTextContent('It cannot be sent before that.');
    await waitFor(() => {
      expect(sent(downloadAttachmentRoute).map((call) => call?.params?.['attachmentId'])).toContain(
        PDF,
      );
    });
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(
      within(box).getByRole('button', { name: 'I compared the PDF with the drawing' }),
    );

    await waitFor(() => {
      expect(sent(confirmSubmittalDrawingRoute)).toHaveLength(1);
    });
    expect(sent(confirmSubmittalDrawingRoute)[0]).toMatchObject({
      params: { attachmentId: DXF },
      ifMatch: draft(READY).rowVersion,
    });
  });

  it('lets the CAD file be downloaded by who the server says may, and by nobody else', async () => {
    const { sent } = await open({ records: [draft(READY)], files: [stored] });
    await panel();

    await userEvent.click(screen.getByRole('button', { name: 'Download the CAD file' }));

    await waitFor(() => {
      expect(sent(downloadAttachmentRoute).map((call) => call?.params?.['attachmentId'])).toContain(
        DXF,
      );
    });
  });

  it('offers no CAD download to who reads only its PDF', async () => {
    await open({
      records: [draft({ ...READY, mayConfirm: false, mayDownloadSource: false })],
      files: [stored],
    });
    await panel();

    expect(screen.queryByRole('button', { name: 'Download the CAD file' })).not.toBeInTheDocument();
  });

  it('says the PDF is being made, and why it could not be', async () => {
    await open({
      records: [
        draft({
          ...READY,
          status: 'failed',
          failureCode: 'TOO_LARGE',
          pdfAttachmentId: null,
          mayConfirm: false,
        }),
      ],
      files: [stored],
    });

    const box = await panel();
    expect(box).toHaveTextContent('too large to convert');
    expect(box).toHaveTextContent('upload that file instead');
  });

  it('is not uploaded as DWG, and the person is told what to save it as', async () => {
    const { sent } = await open({ records: [draft(undefined)] });
    const input = await screen.findByLabelText('Choose a file', {}, { timeout: 5000 });

    await userEvent.upload(input, new File(['AC10'], 'S-101.dwg'));
    await userEvent.selectOptions(screen.getByLabelText('What the file is'), 'primary');
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));

    expect(
      await screen.findByText(/DWG file, which cannot be read. Save it as DXF or PDF/),
    ).toBeInTheDocument();
    expect(sent(createAttachmentRoute)).toHaveLength(0);
  });

  it('offers the drawing number its title block names', async () => {
    titleBlock.mockResolvedValue({
      from: ['dxf'],
      values: { number: 'S-101', title: 'Ground floor slab' },
      paper: 'A1',
    });
    const { sent } = await open({ records: [draft(undefined)] });
    const input = await screen.findByLabelText('Choose a file', {}, { timeout: 5000 });

    await userEvent.upload(input, new File(['0'], 'S-101.dxf'));
    await userEvent.click(await screen.findByRole('button', { name: 'Use as drawing number' }));

    await waitFor(() => {
      expect(sent(updateSubmittalRoute)[0]?.body).toEqual({ drawingRef: 'S-101' });
    });
  });
});
