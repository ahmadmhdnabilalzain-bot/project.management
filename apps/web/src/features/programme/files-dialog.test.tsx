/** What the files dialog says about a file it could not read or could not fill. */
import { applyProgrammeImportRoute, type ProgrammeImport } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeProgramme, UPLOADED, type FakeProgramme } from '../../test/fake-programme';
import { renderApp } from '../../test/render-app';

// The upload itself is the attachment module's and has its own tests.
vi.mock('../../api/upload-record-file', () => ({
  attemptFor: () => ({}),
  uploadRecordFile: () => Promise.resolve({ id: UPLOADED }),
}));

const UNKNOWN_ENCODING: ProgrammeImport = {
  id: '0190c7a1-0000-7000-8000-00000000f1f2',
  projectId: TEST_PROJECT.projectId,
  format: 'xer',
  status: 'invalid',
  report: {
    activities: 0,
    links: 0,
    refusal: 'FILE_ENCODING_UNKNOWN',
    faults: [],
    warnings: [],
  },
};

async function openFiles(
  server: FakeProgramme,
  permissions = ['schedule:view', 'schedule:import'],
) {
  const fake = fakeProgramme(server);
  await renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/programme`,
    permissions,
    apiClient: fake.client,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Files' }));
  const applied = () =>
    fake.call.mock.calls
      .filter(([route]) => route.operationId === applyProgrammeImportRoute.operationId)
      .map(([, options]) => options?.body);
  return { dialog: within(screen.getByRole('dialog', { name: 'Files' })), applied };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the files of a programme', () => {
  it('asks_for_the_encoding_only_when_it_could_not_be_told', async () => {
    const { dialog, applied } = await openFiles({ importResult: UNKNOWN_ENCODING });
    expect(dialog.queryByLabelText('Text encoding')).not.toBeInTheDocument();

    await userEvent.upload(
      dialog.getByLabelText('Primavera XER or Project XML file'),
      new File(['x'], 'a.xer'),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Replace the programme' }));
    await userEvent.selectOptions(await dialog.findByLabelText('Text encoding'), 'windows-1256');
    await userEvent.click(dialog.getByRole('button', { name: 'Replace the programme' }));

    await waitFor(() => {
      expect(applied()).toHaveLength(2);
    });
    expect(applied()[0]).not.toHaveProperty('codePage');
    expect(applied()[1]).toMatchObject({ codePage: 'windows-1256' });
  });

  it('closes_without_a_question_once_the_file_is_in', async () => {
    const { dialog } = await openFiles({
      importResult: {
        ...UNKNOWN_ENCODING,
        status: 'applied',
        report: { activities: 2, links: 1, refusal: null, faults: [], warnings: [] },
      },
    });
    await userEvent.upload(
      dialog.getByLabelText('Primavera XER or Project XML file'),
      new File(['x'], 'a.xer'),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Replace the programme' }));
    expect(await dialog.findByText('Imported. Activities: 2. Links: 1.')).toBeInTheDocument();

    await userEvent.click(dialog.getByRole('button', { name: 'Close' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Files' })).not.toBeInTheDocument();
    });
  });

  it('gives_the_baseline_file_to_who_may_load_files', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    const { dialog } = await openFiles({});

    await userEvent.click(dialog.getByRole('button', { name: 'Download the baseline file' }));

    await waitFor(() => {
      expect(saved).toEqual(['baseline-programme.csv']);
    });
  });

  it('offers_no_baseline_file_to_who_may_not_load_files', async () => {
    const { dialog } = await openFiles({}, ['schedule:view']);

    expect(dialog.getByRole('button', { name: 'Primavera (XER)' })).toBeInTheDocument();
    expect(
      dialog.queryByRole('button', { name: 'Download the baseline file' }),
    ).not.toBeInTheDocument();
  });

  it('names_the_activities_whose_second_limit_a_file_left_out', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const { dialog } = await openFiles({
      fileHeaders: { 'x-pm-constraints-not-kept': 'A10,B%2F2' },
    });

    await userEvent.click(dialog.getByRole('button', { name: 'Microsoft Project (XML)' }));

    expect(await dialog.findByText(/A10, B\/2/)).toBeInTheDocument();
  });

  it('imports_over_Arabic_names_only_after_it_is_told_to', async () => {
    const lost: ProgrammeImport = {
      ...UNKNOWN_ENCODING,
      report: {
        activities: 0,
        links: 0,
        refusal: 'PROGRAMME_IMPORT_WOULD_LOSE',
        faults: [],
        warnings: [{ code: 'ARABIC_NAME_LOST', ref: 'A10' }],
      },
    };
    const done: ProgrammeImport = {
      ...UNKNOWN_ENCODING,
      status: 'applied',
      report: { activities: 2, links: 0, refusal: null, faults: [], warnings: [] },
    };
    const { dialog, applied } = await openFiles({ importResult: lost, discardResult: done });
    await userEvent.upload(
      dialog.getByLabelText('Primavera XER or Project XML file'),
      new File(['x'], 'plan.xer'),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Replace the programme' }));
    expect(await dialog.findByRole('region', { name: 'Faults and warnings' })).toHaveTextContent(
      'The Arabic name would be lost: A10',
    );
    expect(dialog.getByText(/would lose/)).toBeInTheDocument();

    await userEvent.click(dialog.getByRole('button', { name: 'Import and drop these values' }));

    await waitFor(() => {
      expect(
        applied().map((body) => (body as { discardUnmatched?: boolean }).discardUnmatched),
      ).toEqual([undefined, true]);
    });
  });

  it('shows_every_loss_in_words_before_it_can_be_accepted', async () => {
    const warnings = Array.from({ length: 40 }, (_, i) => ({
      code: 'ARABIC_NAME_LOST',
      ref: `A${i}`,
    }));
    const { dialog } = await openFiles({
      importResult: {
        ...UNKNOWN_ENCODING,
        report: {
          activities: 0,
          links: 0,
          refusal: 'PROGRAMME_IMPORT_WOULD_LOSE',
          faults: [],
          warnings,
        },
      },
    });
    await userEvent.upload(
      dialog.getByLabelText('Primavera XER or Project XML file'),
      new File(['x'], 'a.xer'),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Replace the programme' }));

    const list = await dialog.findByRole('region', { name: 'Faults and warnings' });

    expect(within(list).getAllByRole('listitem')).toHaveLength(40);
    expect(list).toHaveTextContent('The Arabic name would be lost: A39');
    expect(list).toHaveAttribute('tabindex', '0');
    expect(dialog.getByRole('button', { name: 'Import and drop these values' })).toBeVisible();
  });
});
