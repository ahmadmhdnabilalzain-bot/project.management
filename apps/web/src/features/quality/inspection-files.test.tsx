import type { AttachmentResponse, InspectionDetail } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Transfer from '../../api/upload-transfer';
import { sendFile } from '../../api/upload-transfer';
import { TEST_PROJECT } from '../../test/fake-api';
import { inspection, materialInspection, SEEN_BY } from '../../test/fake-inspections';
import { inspectionServer, materialServer, sent } from '../../test/inspection-server';
import { renderApp } from '../../test/render-app';

vi.mock('../../api/upload-transfer', async (load) => ({
  ...(await load<typeof Transfer>()),
  sendFile: vi.fn(),
  sha256Of: vi.fn(() => Promise.resolve('a'.repeat(64))),
}));

const file = (filename: string, status: AttachmentResponse['status']) =>
  ({ id: `${filename}-id`, filename, status, contentType: 'image/jpeg' }) as AttachmentResponse;

async function open(record: InspectionDetail, files: readonly AttachmentResponse[] = []) {
  const fake = inspectionServer(record, undefined, true, files);
  await renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/quality/inspections/${record.id}`,
    apiClient: fake.client,
  });
  const heading = await screen.findByRole('heading', { name: 'Photos and files' });
  return { ...fake, card: within(heading.closest('section') ?? document.body) };
}

const draft = () => inspection({ status: 'draft', actions: ['edit', 'answer', 'attach'] });
const photo = () => new File(['x'], 'joint.jpg', { type: 'image/jpeg' });

describe('the photos and files of an inspection', () => {
  beforeEach(() => {
    vi.mocked(sendFile).mockReset().mockResolvedValue();
  });

  it.each(['Take a photo', 'Choose a file'])(
    'are added to the attempt shown as soon as they are picked: %s',
    async (control) => {
      const record = draft();
      const { call, card } = await open(record);
      await userEvent.setup().upload(card.getByLabelText(control), photo());

      await waitFor(() => {
        expect(sent(call, 'completeAttachmentUpload')).toHaveLength(1);
      });
      expect(sent(call, 'createAttachment')[0]).toMatchObject({
        body: { recordType: 'wir', recordId: record.attemptId, filename: 'joint.jpg' },
      });
    },
  );

  it('of a material inspection are read and added as its own', async () => {
    const record = materialInspection({ status: 'draft', actions: ['edit', 'attach'] });
    const { client, call } = materialServer(record);
    await renderApp({
      path: `/projects/${TEST_PROJECT.projectId}/quality/materials/${record.id}`,
      apiClient: client,
    });
    await userEvent.setup().upload(await screen.findByLabelText('Choose a file'), photo());

    await waitFor(() => {
      expect(sent(call, 'completeAttachmentUpload')).toHaveLength(1);
    });
    const attempt = { recordType: 'mir', recordId: record.attemptId };
    expect(sent(call, 'listAttachments')[0]).toMatchObject({ query: attempt });
    expect(sent(call, 'createAttachment')[0]).toMatchObject({ body: attempt });
  });

  it('open the camera of a phone from "Take a photo"', async () => {
    const { card } = await open(draft());

    expect(card.getByLabelText('Take a photo')).toHaveAttribute('capture', 'environment');
    expect(card.getByLabelText('Take a photo')).toHaveAttribute('accept', 'image/*');
  });

  it('are listed with the state of each, and offered to be opened once clean', async () => {
    const { card } = await open(SEEN_BY.contractor, [
      file('clean.jpg', 'clean'),
      file('new.jpg', 'quarantined'),
    ]);

    expect(await card.findByText('clean.jpg')).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Open clean.jpg' })).toBeInTheDocument();
    expect(card.getByText('Being checked')).toBeInTheDocument();
    // Without the server's offer nothing can be added.
    expect(card.queryByLabelText('Choose a file')).not.toBeInTheDocument();
  });

  it('show each clean photo small, and large when it is opened', async () => {
    const { card } = await open(SEEN_BY.contractor, [file('clean.jpg', 'clean')]);

    const small = await card.findByRole('img', { name: 'clean.jpg' });
    expect(small).toHaveAttribute('src', 'https://storage.example.test/clean.jpg');
    expect(small).toHaveAttribute('loading', 'lazy');

    await userEvent.setup().click(card.getByRole('button', { name: 'Open clean.jpg' }));
    expect(card.getAllByRole('img', { name: 'clean.jpg' })).toHaveLength(2);
  });

  it('close a photo of the earlier attempt when the work is inspected again', async () => {
    const returned = inspection({ status: 'returned', actions: ['newAttempt'] });
    const redraft = inspection({
      status: 'draft',
      actions: ['attach'],
      attemptNo: 2,
      attemptId: '0190c7a1-0000-7000-8000-00000000d002',
    });
    const fake = inspectionServer(returned, undefined, true, [file('clean.jpg', 'clean')]);
    let shown = returned;
    const answer = fake.call.getMockImplementation();
    fake.call.mockImplementation(async (route, options) => {
      if (route.operationId === 'startInspectionAttempt') shown = redraft;
      return route.operationId === 'startInspectionAttempt' ||
        route.operationId === 'getInspectionRequest'
        ? { status: 200, data: shown }
        : (answer?.(route, options) ?? { status: 500, data: {} });
    });
    await renderApp({
      path: `/projects/${TEST_PROJECT.projectId}/quality/inspections/${returned.id}`,
      apiClient: fake.client,
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Open clean.jpg' }));
    expect(screen.getAllByRole('img', { name: 'clean.jpg' })).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Ask to be inspected again' }));

    await screen.findByLabelText('Choose a file');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Open clean.jpg' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });
    expect(screen.getAllByRole('img', { name: 'clean.jpg' })).toHaveLength(1);
  });

  it('send the chosen file again with "Try again" after a lost signal', async () => {
    vi.mocked(sendFile).mockRejectedValueOnce(new Error('lost'));
    const { call, card } = await open(draft());
    const user = userEvent.setup();
    await user.upload(card.getByLabelText('Take a photo'), photo());

    await user.click(await card.findByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(sent(call, 'completeAttachmentUpload')).toHaveLength(1);
    });
    expect(vi.mocked(sendFile)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sendFile).mock.calls[1]?.[0].body).toHaveProperty('name', 'joint.jpg');
  });

  it('say that an upload failed', async () => {
    vi.mocked(sendFile).mockRejectedValue(new Error('lost'));
    const { card } = await open(draft());
    await userEvent.setup().upload(card.getByLabelText('Choose a file'), photo());

    expect(await card.findByText('The file was not added')).toBeInTheDocument();
  });

  it('are not shown to a reader of the status only', async () => {
    const record = SEEN_BY.client;
    await renderApp({
      path: `/projects/${TEST_PROJECT.projectId}/quality/inspections/${record.id}`,
      apiClient: inspectionServer(record).client,
    });
    await screen.findByText('Your company sees the status and the result of this request.');

    expect(screen.queryByRole('heading', { name: 'Photos and files' })).not.toBeInTheDocument();
  });
});
