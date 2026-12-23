import {
  completeAttachmentRoute,
  createAttachmentRoute,
  removeSubmittalFileRoute,
  setSubmittalFileRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import {
  attachment,
  fakeSubmittals,
  submittal,
  type FakeSubmittals,
} from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';
import type * as Transfer from './upload-transfer';
import { sendFile, UploadFailedError } from './upload-transfer';

vi.mock('./upload-transfer', async (load) => ({
  ...(await load<typeof Transfer>()),
  sendFile: vi.fn(),
  sha256Of: vi.fn(() => Promise.resolve('a'.repeat(64))),
}));

// The viewer draws on a canvas with a worker; these tests are about everything round it.
vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${submittal().id}`;
const SHEET = attachment();
const EXTRA = attachment({
  id: '0190c7a1-0000-7000-8000-00000000a002',
  filename: 'old-photo.jpg',
  contentType: 'image/jpeg',
  status: 'quarantined',
});
const draft = (changes = {}) =>
  submittal({
    state: 'draft',
    reviewSteps: [],
    actions: ['edit', 'submit'],
    files: [{ attachmentId: SHEET.id, role: 'datasheet' }],
    ...changes,
  });

async function open(server: FakeSubmittals) {
  const submittals = fakeSubmittals(server);
  await renderApp({
    path: RECORD,
    permissions: ['submittal:view'],
    apiClient: submittals.client,
  });
  const sent = (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  await screen.findByRole('heading', { level: 2, name: 'Files' });
  return { sent };
}

async function choose(role: string) {
  await userEvent.selectOptions(await screen.findByLabelText('What the file is'), role);
  await userEvent.upload(
    screen.getByLabelText('Choose a file'),
    new File(['%PDF-1.7'], 'compliance.pdf', { type: 'application/pdf' }),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
}

beforeEach(() => {
  vi.mocked(sendFile).mockReset().mockResolvedValue();
});

describe('files on a submittal', () => {
  it('says_what_each_file_is_and_where_its_check_stands', async () => {
    await open({ records: [draft()], files: [SHEET, EXTRA] });
    expect((await screen.findAllByText('tile-data-sheet.pdf')).length).toBeGreaterThan(0);
    expect(screen.getByText('Data sheet', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Passed the safety check')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Uploaded, not part of this submittal' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Being checked')).toBeInTheDocument();
    // Only a file that passed its check can be opened.
    expect(screen.getAllByRole('button', { name: 'Open' })).toHaveLength(1);
  });

  it('uploads_confirms_and_then_names_the_file', async () => {
    const { sent } = await open({ records: [draft()], files: [SHEET] });
    await choose('compliance_statement');
    await waitFor(() => {
      expect(sent(setSubmittalFileRoute)).toHaveLength(1);
    });
    expect(sent(createAttachmentRoute)[0]?.body).toMatchObject({
      recordType: 'submittal_revision',
      recordId: draft().revisionId,
      filename: 'compliance.pdf',
      contentType: 'application/pdf',
    });
    expect(sent(createAttachmentRoute)[0]?.idempotencyKey).toBeTruthy();
    expect(vi.mocked(sendFile).mock.calls[0]?.[0].url).toBe('https://storage.example.test/slot');
    expect(sent(completeAttachmentRoute)[0]?.body).toEqual({ sha256: 'a'.repeat(64) });
    expect(sent(setSubmittalFileRoute)[0]).toMatchObject({
      body: { role: 'compliance_statement' },
      ifMatch: 4,
    });
  });

  it('keeps_the_choice_when_the_upload_fails_and_names_nothing', async () => {
    vi.mocked(sendFile).mockRejectedValueOnce(new UploadFailedError(0));
    const { sent } = await open({ records: [draft()], files: [SHEET] });
    await choose('compliance_statement');
    expect(await screen.findByText('The file was not added')).toBeInTheDocument();
    expect(sent(setSubmittalFileRoute)).toHaveLength(0);
    expect(screen.getByLabelText('What the file is')).toHaveValue('compliance_statement');
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => {
      expect(sent(setSubmittalFileRoute)).toHaveLength(1);
    });
  });

  it('offers_only_the_roles_of_the_kind', async () => {
    await open({ records: [draft()], files: [] });
    const roles = within(await screen.findByLabelText('What the file is')).getAllByRole('option');
    expect(roles.map((option) => option.textContent)).not.toContain('Drawing');
  });

  it('takes_a_file_off_a_draft', async () => {
    const { sent } = await open({ records: [draft()], files: [SHEET] });
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(sent(removeSubmittalFileRoute)).toHaveLength(1);
    });
    expect(sent(removeSubmittalFileRoute)[0]).toMatchObject({
      params: { attachmentId: SHEET.id },
      ifMatch: 4,
    });
  });

  it('changes_nothing_once_it_is_no_longer_a_draft', async () => {
    await open({ records: [submittal({ files: draft().files })], files: [SHEET] });
    expect((await screen.findAllByText('tile-data-sheet.pdf')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
  });
});
