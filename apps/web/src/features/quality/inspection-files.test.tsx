import type { AttachmentResponse, InspectionDetail } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Transfer from '../../api/upload-transfer';
import { sendFile } from '../../api/upload-transfer';
import { TEST_PROJECT } from '../../test/fake-api';
import { inspection, SEEN_BY } from '../../test/fake-inspections';
import { inspectionServer, sent } from '../../test/inspection-server';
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
