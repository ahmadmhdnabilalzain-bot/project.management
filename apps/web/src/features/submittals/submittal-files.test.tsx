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
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  attachment,
  fakeSubmittals,
  namedFile,
  submittal,
  type FakeSubmittals,
} from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';
import type * as Transfer from '../../api/upload-transfer';
import { sendFile, UploadFailedError } from '../../api/upload-transfer';

vi.mock('../../api/upload-transfer', async (load) => ({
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
    files: [namedFile(SHEET.id, 'datasheet')],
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

/** The list row of a file. */
async function rowOf(filename: string): Promise<HTMLElement> {
  // The upload form names the chosen file too, outside any row.
  const names = await screen.findAllByText(filename, { selector: 'bdi' });
  const row = names.map((name) => name.closest('li')).find(Boolean);
  if (!row) throw new Error(`${filename} is in no row.`);
  return row;
}

beforeEach(() => {
  vi.mocked(sendFile).mockReset().mockResolvedValue();
});

describe('files on a submittal', () => {
  it('says_what_each_file_is_and_where_its_check_stands', async () => {
    await open({ records: [draft()], files: [SHEET, EXTRA] });
    expect((await screen.findAllByText('tile-data-sheet.pdf')).length).toBeGreaterThan(0);
    expect(screen.getByText('Data sheet', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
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

  it('says_why_a_password_protected_file_was_refused_and_lets_it_be_removed', async () => {
    const locked = attachment({
      id: '0190c7a1-0000-7000-8000-00000000a009',
      filename: 'compliance.pdf',
      status: 'scan_failed',
      refusalReason: 'encrypted',
    });
    const server: FakeSubmittals = {
      records: [draft()],
      files: [SHEET],
      failOnce: {
        [completeAttachmentRoute.operationId]: [
          refusal(422, 'ATTACHMENT_ENCRYPTED', completeAttachmentRoute.operationId),
        ],
      },
    };
    const { sent } = await open(server);
    // The server keeps the refused row, and the list is read again after the upload.
    server.files = [SHEET, locked];

    await choose('compliance_statement');

    expect(await screen.findByText('The file was not added')).toBeInTheDocument();
    expect(screen.getByText(/refused file is listed under Files/)).toBeInTheDocument();
    expect(sent(setSubmittalFileRoute)).toHaveLength(0);
    const row = await rowOf('compliance.pdf');
    expect(within(row).getByText('Refused')).toBeInTheDocument();
    expect(within(row).getByText(/protected with a password/)).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(sent(removeSubmittalFileRoute)).toHaveLength(1);
    });
    expect(sent(removeSubmittalFileRoute)[0]).toMatchObject({
      params: { attachmentId: locked.id },
      ifMatch: 4,
    });
  });

  it.each(['pending_upload', 'quarantined', 'clean', 'infected', 'scan_failed'] as const)(
    'gives_a_file_that_is_%s_and_not_part_of_the_draft_a_way_out',
    async (status) => {
      const { sent } = await open({ records: [draft()], files: [SHEET, { ...EXTRA, status }] });
      const row = await rowOf('old-photo.jpg');
      await userEvent.click(within(row).getByRole('button', { name: 'Remove' }));
      await waitFor(() => {
        expect(sent(removeSubmittalFileRoute)).toHaveLength(1);
      });
    },
  );

  it('changes_nothing_once_it_is_no_longer_a_draft', async () => {
    await open({ records: [submittal({ files: draft().files })], files: [SHEET] });
    expect((await screen.findAllByText('tile-data-sheet.pdf')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
  });
});
