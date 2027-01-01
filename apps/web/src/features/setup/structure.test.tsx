import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { testUser } from '../../test/fake-api';
import {
  CLEAN_PREVIEW,
  fakeSetup,
  HOST_ADMINISTRATOR,
  PROJECT_RECORD,
} from '../../test/fake-setup';
import { seriousViolations } from '../../test/axe';
import { renderApp } from '../../test/render-app';
import { STRUCTURE_TEMPLATE } from './structure-template';

const PAGE = `/set-up/projects/${PROJECT_RECORD.id}/structure`;
const open = (server = fakeSetup(), user = HOST_ADMINISTRATOR, language?: 'ar') =>
  renderApp({
    path: PAGE,
    user,
    apiClient: server.client,
    ...(language ? { language } : {}),
  });
const csv = new File(['code,parent_code,name_en,node_type'], 'tree.csv', { type: 'text/csv' });
const choose = async () => {
  await userEvent.upload(await screen.findByLabelText(/Choose a CSV or Excel file/), csv);
};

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

    expect(await screen.findByRole('status')).toHaveTextContent('Imported: 4 new, 1 renamed.');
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

  it('has a template with the columns the import reads, and speaks Arabic', async () => {
    await open(fakeSetup(), HOST_ADMINISTRATOR, 'ar');

    expect(await screen.findByRole('button', { name: 'تنزيل النموذج' })).toBeInTheDocument();
    expect(STRUCTURE_TEMPLATE.split('\r\n')[0]).toBe(
      '\uFEFFcode,parent_code,name_en,name_ar,node_type,responsible_org',
    );
  });
});
