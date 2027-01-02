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
    warningsLeftOut: 0,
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
  const options = () =>
    fake.call.mock.calls
      .filter(([route]) => route.operationId === applyProgrammeImportRoute.operationId)
      .map(([, sent]) => sent);
  const applied = () => options().map((sent) => sent?.body);
  return { dialog: within(screen.getByRole('dialog', { name: 'Files' })), applied, options };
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
        report: {
          activities: 2,
          links: 1,
          refusal: null,
          faults: [],
          warningsLeftOut: 0,
          warnings: [],
        },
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
        warningsLeftOut: 0,
        warnings: [{ code: 'ARABIC_NAME_LOST', ref: 'A10' }],
      },
    };
    const done: ProgrammeImport = {
      ...UNKNOWN_ENCODING,
      status: 'applied',
      report: {
        activities: 2,
        links: 0,
        refusal: null,
        faults: [],
        warningsLeftOut: 0,
        warnings: [{ code: 'ARABIC_NAME_LOST', ref: 'A10' }],
      },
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
    expect(dialog.getByText(/would remove activities/)).toBeInTheDocument();

    await userEvent.click(dialog.getByRole('button', { name: 'Import and accept these losses' }));

    await waitFor(() => {
      expect(
        applied().map((body) => (body as { discardUnmatched?: boolean }).discardUnmatched),
      ).toEqual([undefined, true]);
    });
    // Once it is in, the same loss has happened: it is no longer told as one to come.
    const list = dialog.getByRole('region', { name: 'Faults and warnings' });
    await waitFor(() => {
      expect(list).toHaveTextContent('The Arabic name was not kept: A10');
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
          warningsLeftOut: 0,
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
    expect(dialog.getByRole('button', { name: 'Import and accept these losses' })).toBeVisible();
  });

  it('gives applying a file longer than an ordinary call', async () => {
    const { dialog, options } = await openFiles({ importResult: UNKNOWN_ENCODING });
    await userEvent.upload(
      dialog.getByLabelText('Primavera XER or Project XML file'),
      new File(['x'], 'a.xer'),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Replace the programme' }));

    await waitFor(() => {
      expect(options().map((one) => one?.timeoutMs)).toEqual([120_000]);
    });
  });

  it('says how many warnings it does not list', async () => {
    const { dialog } = await openFiles({
      importResult: {
        ...UNKNOWN_ENCODING,
        report: {
          activities: 0,
          links: 0,
          refusal: 'PROGRAMME_IMPORT_WOULD_LOSE',
          faults: [],
          warnings: [{ code: 'ACTIVITY_REMOVED', ref: 'A10' }],
          warningsLeftOut: 101,
        },
      },
    });
    await userEvent.upload(
      dialog.getByLabelText('Primavera XER or Project XML file'),
      new File(['x'], 'a.xer'),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Replace the programme' }));

    expect(await dialog.findByText('101 more warnings are not listed.')).toBeVisible();
    expect(dialog.getByRole('region', { name: 'Faults and warnings' })).toHaveTextContent(
      'The activity is not in the file and would be removed: A10',
    );
  });

  it('draws a long list of warnings a part at a time, and all of it on request', async () => {
    const warnings = Array.from({ length: 1201 }, (_, i) => ({
      code: 'ARABIC_NAME_LOST' as const,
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
          warningsLeftOut: 0,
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
    // Queried by tag: finding a thousand by role is slow.
    const drawn = () => list.querySelectorAll('li').length;
    expect(drawn()).toBe(500);
    expect(dialog.getByText('Showing 500 of 1201 warnings')).toBeVisible();

    await userEvent.click(dialog.getByRole('button', { name: 'Show more warnings' }));
    expect(drawn()).toBe(1000);
    await userEvent.click(dialog.getByRole('button', { name: 'Show more warnings' }));

    expect(drawn()).toBe(1201);
    expect(dialog.queryByRole('button', { name: 'Show more warnings' })).not.toBeInTheDocument();
    expect(dialog.queryByText(/^Showing /)).not.toBeInTheDocument();
  });
});
