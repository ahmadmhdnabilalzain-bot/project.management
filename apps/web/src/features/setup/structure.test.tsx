import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { API_CLIENT_ERROR, ApiError } from '../../api/errors';
import { testUser } from '../../test/fake-api';
import {
  CLEAN_PREVIEW,
  fakeSetup,
  HOST_ADMINISTRATOR,
  PROJECT_RECORD,
} from '../../test/fake-setup';
import { refusal } from '../../test/fake-api';
import { seriousViolations } from '../../test/axe';
import { renderApp } from '../../test/render-app';

const PAGE = `/set-up/projects/${PROJECT_RECORD.id}/structure`;
const open = (server = fakeSetup(), user = HOST_ADMINISTRATOR, language?: 'ar') =>
  renderApp({
    path: PAGE,
    user,
    apiClient: server.client,
    ...(language ? { language } : {}),
  });
const csv = new File(['code,parent_code,name_en,node_type'], 'tree.csv', { type: 'text/csv' });
const choose = async (file: File = csv) => {
  await userEvent.upload(await screen.findByLabelText(/Choose a CSV or Excel file/), file);
};
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const checkFile = async () => {
  await choose();
  await press('Check the file');
  await screen.findByRole('region', { name: /What the file would do|Problems to correct/ });
};
const importIt = async () => {
  await checkFile();
  await press('Import');
};
const NOTHING_TO_DO = { ...CLEAN_PREVIEW, added: 0, renamed: 0, companiesSet: 0, entries: [] };
const noAnswer = new ApiError({
  code: API_CLIENT_ERROR.timeout,
  message: 'No answer.',
  operation: 'importStructure',
});

describe('importing work packages and places', () => {
  it('says in its own words whether a file is chosen, and which', async () => {
    await open();
    const input = await screen.findByLabelText(/Choose a CSV or Excel file/);
    expect(input).toHaveAccessibleDescription('No file chosen');

    await choose();

    expect(input).toHaveAccessibleDescription('tree.csv');
  });

  it('writes nothing until the preview is confirmed', async () => {
    const server = fakeSetup();
    await open(server);
    await choose();
    await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(await screen.findByText('New entries')).toBeInTheDocument();
    expect(server.sent('importStructure')).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Import' }));

    await screen.findByRole('button', { name: 'Import another file' });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Imported: 4 new, 1 renamed, 2 work packages given a company.',
    );
    expect(screen.getByRole('status')).toHaveFocus();
    const [checked] = server.sent('previewStructureImport');
    const [imported] = server.sent('importStructure');
    expect(imported?.body).toEqual(checked?.body);
    expect(imported?.idempotencyKey).toBeDefined();
  });

  it('names each problem by row and column, and offers no import', async () => {
    await open(
      fakeSetup({
        preview: {
          ...CLEAN_PREVIEW,
          added: 0,
          faultCount: 1,
          faults: [{ row: 7, column: 'responsible_org', code: 'UNKNOWN_COMPANY', params: {} }],
        },
      }),
    );
    await choose();
    await userEvent.click(screen.getByRole('button', { name: 'Check the file' }));

    expect(await screen.findByRole('cell', { name: '7' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'responsible_org' })).toBeInTheDocument();
    expect(screen.getByText('No company of this name is on the project.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('asks for a file first', async () => {
    const server = fakeSetup();
    await open(server);
    await userEvent.click(await screen.findByRole('button', { name: 'Check the file' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Choose a file first.');
    expect(server.sent('previewStructureImport')).toEqual([]);
  });

  it('is not offered to a person who may not change the project', async () => {
    await open(fakeSetup(), testUser({ companyPermissions: ['participant:view'] }));

    expect(await screen.findByText(/no such project/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check the file' })).not.toBeInTheDocument();
  });

  it('offers the Excel template, whose code columns are formatted as text', async () => {
    await open(fakeSetup(), HOST_ADMINISTRATOR, 'ar');

    const link = await screen.findByRole('link', { name: 'تنزيل النموذج' });
    expect(link).toHaveAttribute('href', '/templates/work-packages-and-places.xlsx');
    expect(link).toHaveAttribute('download');
  });
});

describe('what a checked file shows', () => {
  it('lists the codes as they will be stored, and what happens to each', async () => {
    await open();
    await checkFile();

    expect(screen.getByRole('row', { name: /STR\/001 Raft No change/ })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /B1 Tower A New/ })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /STR Structure Renamed/ })).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows a long list a page at a time, all of it in the end', async () => {
    const entries = Array.from({ length: 120 }, (_, at) => ({
      row: at + 2,
      kind: 'location' as const,
      code: `P${String(at)}`,
      nameEn: 'Plot',
      change: 'added' as const,
    }));
    await open(fakeSetup({ preview: { ...CLEAN_PREVIEW, entries } }));
    await checkFile();
    expect(screen.getAllByRole('row')).toHaveLength(51);

    await press('Show more');
    await press('Show more');

    expect(screen.getAllByRole('row')).toHaveLength(121);
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('says the result aloud and takes the keyboard to it', async () => {
    await open();
    await checkFile();

    expect(screen.getByRole('status')).toHaveTextContent('The file was checked.');
    expect(
      screen.getByRole('region', { name: 'What the file would do' }).parentElement,
    ).toHaveFocus();
  });

  it('is forgotten when another file is chosen, so the old one cannot go in', async () => {
    await open();
    await checkFile();

    await choose(new File(['x'], 'other.csv'));

    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
    expect(screen.queryByText('New entries')).not.toBeInTheDocument();
  });

  it('offers no import for a file that changes nothing', async () => {
    await open(fakeSetup({ preview: NOTHING_TO_DO }));
    await checkFile();

    expect(screen.getByText(/The file changes nothing/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
  });

  it('says that the example rows of the template are left out', async () => {
    await open(fakeSetup({ preview: { ...CLEAN_PREVIEW, exampleRows: 5 } }));
    await checkFile();

    expect(
      screen.getByText('5 example rows of the template are not imported.'),
    ).toBeInTheDocument();
  });

  it.each([
    ['NOT_TEXT', {}, /Format the column as text and type the code again/],
    ['UNREADABLE', { reason: 'notUtf8' }, /not saved as UTF-8/],
    ['UNREADABLE', { reason: 'formulaError' }, /formula error/],
  ] as const)('says why: %s %j', async (code, params, words) => {
    const faults = [{ row: 2, column: 'code', code, params }];
    await open(fakeSetup({ preview: { ...NOTHING_TO_DO, faults, faultCount: 1 } }));
    await checkFile();

    expect(screen.getByRole('cell', { name: words })).toBeInTheDocument();
  });

  it('sends nothing for a file over the size of a screen upload', async () => {
    const server = fakeSetup();
    await open(server);
    await choose(new File([new Uint8Array(700 * 1024 + 1)], 'big.csv'));
    await press('Check the file');

    expect(screen.getByRole('alert')).toHaveTextContent('over 700 KB');
    expect(server.sent('previewStructureImport')).toEqual([]);
  });
});

describe('an import whose answer is lost', () => {
  it('looks up what happened, and says it was done', async () => {
    const server = fakeSetup({ importFails: noAnswer, laterPreview: NOTHING_TO_DO });
    await open(server);
    await importIt();

    expect(await screen.findByText(/The import was done/)).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    expect(server.sent('previewStructureImport')).toHaveLength(2);
  });

  it('says so when the project does not have it, and asks again with the same key', async () => {
    const server = fakeSetup({ importFails: noAnswer });
    await open(server);
    await importIt();
    await screen.findByText(/does not have it yet/);

    await press('Import');

    const [first, second] = server.sent('importStructure');
    expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
  });

  it('does not look up a refusal: it was refused', async () => {
    const server = fakeSetup({ importFails: refusal(422, 'VALIDATION_FAILED', 'importStructure') });
    await open(server);
    await importIt();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(server.sent('previewStructureImport')).toHaveLength(1);
  });

  it('takes a new key after a new check of the same file', async () => {
    const server = fakeSetup({ importFails: refusal(422, 'VALIDATION_FAILED', 'importStructure') });
    await open(server);
    await importIt();
    await press('Check the file');
    await userEvent.click(await screen.findByRole('button', { name: 'Import' }));

    const [first, second] = server.sent('importStructure');
    expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
  });
});
