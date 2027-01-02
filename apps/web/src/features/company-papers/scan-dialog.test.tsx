import type { DocumentCheck } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendFile } from '../../api/upload-transfer';
import type * as Transfer from '../../api/upload-transfer';
import { seriousViolations } from '../../test/axe';
import { testUser } from '../../test/fake-api';
import {
  fakePapers,
  HOLDER_PERMISSIONS,
  licence,
  paperId,
  passport,
  person,
  scan,
  type FakePapers,
} from '../../test/fake-papers';
import { renderApp } from '../../test/render-app';

// Only the bytes' own request is stood in for; the fingerprint is computed for real.
vi.mock('../../api/upload-transfer', async (load) => ({
  ...(await load<typeof Transfer>()),
  sendFile: vi.fn(() => Promise.resolve()),
}));

const PERSON = `/company/people/${person().id}`;

async function openFiles(
  server: FakePapers = {},
  permissions = [...HOLDER_PERMISSIONS],
  { path = PERSON, paper = 'Passport' } = {},
) {
  const papers = fakePapers(server);
  await renderApp({
    path,
    language: 'en',
    apiClient: papers.client,
    user: testUser({ companyPermissions: permissions }),
  });
  await userEvent.click(await screen.findByRole('button', { name: `Files of ${paper}` }));
  return { ...papers, dialog: within(screen.getByRole('dialog')) };
}

afterEach(() => {
  vi.mocked(sendFile).mockClear();
});

const holder = [...HOLDER_PERMISSIONS, 'worker:view_identity'];

describe('the files of a person’s paper', () => {
  it('asks_why_before_a_file_is_opened_and_sends_the_reason', async () => {
    const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const { dialog, sent } = await openFiles({ scans: [scan()] }, holder);
    const download = await dialog.findByRole('button', { name: 'Download visa.pdf' });

    await userEvent.click(download);
    expect(dialog.getByText('Choose a reason first.')).toBeVisible();
    expect(sent('openPersonDocumentScan')).toHaveLength(0);

    await userEvent.selectOptions(
      dialog.getByRole('combobox', { name: /Reason for opening/ }),
      'audit',
    );
    await userEvent.click(download);

    await waitFor(() => {
      expect(save).toHaveBeenCalled();
    });
    expect(sent('openPersonDocumentScan')[0]).toMatchObject({ body: { reasonCode: 'audit' } });
    save.mockRestore();
  });

  it('adds_a_file_slot_bytes_and_confirmation', async () => {
    const { dialog, sent } = await openFiles({}, holder);
    await userEvent.click(await dialog.findByRole('button', { name: 'Add the file' }));
    expect(dialog.getByText('Choose a file first.')).toBeVisible();

    const file = new File(['%PDF-1.7'], 'visa.pdf', { type: 'application/pdf' });
    await userEvent.upload(dialog.getByLabelText('Choose a file'), file);
    await userEvent.click(dialog.getByRole('button', { name: 'Add the file' }));

    await waitFor(() => {
      expect(sent('completePersonDocumentScan')).toHaveLength(1);
    });
    expect(sent('createPersonDocumentScan')[0]).toMatchObject({
      body: { filename: 'visa.pdf', contentType: 'application/pdf', sizeBytes: 8 },
    });
    expect(sendFile).toHaveBeenCalledOnce();
  });

  it('says_when_a_file_was_not_added', async () => {
    vi.mocked(sendFile).mockRejectedValueOnce(new Error('offline'));
    const { dialog, sent } = await openFiles({}, holder);
    await userEvent.upload(
      await dialog.findByLabelText('Choose a file'),
      new File(['x'], 'a.pdf', { type: 'application/pdf' }),
    );

    await userEvent.click(dialog.getByRole('button', { name: 'Add the file' }));

    expect(await dialog.findByText('The file was not added')).toBeVisible();
    expect(sent('completePersonDocumentScan')).toHaveLength(0);
  });

  it('removes_a_file_only_after_a_question', async () => {
    const { dialog, sent } = await openFiles({ scans: [scan()] }, holder);
    await userEvent.click(await dialog.findByRole('button', { name: 'Remove visa.pdf' }));
    expect(sent('removePersonDocumentScan')).toHaveLength(0);

    await userEvent.click(dialog.getByRole('button', { name: 'Remove file' }));

    await waitFor(() => {
      expect(sent('removePersonDocumentScan')).toHaveLength(1);
    });
  });

  it('offers_no_download_of_a_file_that_did_not_pass_and_reads_to_a_screen_reader', async () => {
    const { dialog } = await openFiles(
      {
        scans: [
          scan({ id: paperId('0f101'), filename: 'bad.pdf', status: 'infected' }),
          scan({
            id: paperId('0f102'),
            filename: 'locked.pdf',
            status: 'scan_failed',
            refusalReason: 'encrypted',
          }),
        ],
      },
      holder,
    );

    expect(await dialog.findByText('Refused: virus found')).toBeVisible();
    expect(dialog.getByText('Refused: password protected')).toBeVisible();
    expect(dialog.queryByRole('button', { name: /Download/ })).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it('takes_and_loses_no_file_once_the_paper_is_archived', async () => {
    const { dialog } = await openFiles(
      { papers: [passport({ state: 'archived' })], scans: [scan()] },
      holder,
    );

    expect(await dialog.findByRole('button', { name: 'Download visa.pdf' })).toBeVisible();
    expect(dialog.queryByRole('button', { name: /Remove|Add the file/ })).toBeNull();
  });
});

describe('the automatic check of a paper', () => {
  const ready = scan();

  it.each([
    [{ state: 'pending', differs: [] }, 'Comparing the files with what was entered'],
    [{ state: 'done', differs: [] }, 'The files show what was entered'],
    [{ state: 'not_run', differs: [] }, 'The files could not be compared'],
  ] satisfies [DocumentCheck, string][])('says_where_the_check_stands %j', async (check, words) => {
    const { dialog } = await openFiles({ scans: [ready], check }, holder);

    expect(await dialog.findByText(words, { exact: false })).toBeVisible();
  });

  it.each([
    ['company', { path: '/company/papers', paper: 'Trade licence' }, false],
    ['person', { path: PERSON, paper: 'Passport' }, true],
  ])(
    'claims_no_more_than_the_last_four_characters_of_a_%s_number',
    async (_name, where, isEnding) => {
      const { dialog } = await openFiles(
        { company: [licence()], scans: [ready], check: { state: 'done', differs: [] } },
        holder,
        where,
      );

      expect(await dialog.findByText('automatic check', { exact: false })).toBeVisible();
      expect(dialog.queryByText('last four characters', { exact: false }) !== null).toBe(isEnding);
    },
  );

  it('names_each_field_the_files_do_not_show_and_blocks_nothing', async () => {
    const check: DocumentCheck = { state: 'done', differs: ['number', 'expiry_date'] };
    const { dialog } = await openFiles({ scans: [ready], check }, holder);

    expect(await dialog.findByText('Number (last four characters)')).toBeVisible();
    expect(dialog.getByText('Expiry date')).toBeVisible();
    expect(dialog.queryByText('Issue date')).not.toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Add the file' })).toBeEnabled();
  });
});
