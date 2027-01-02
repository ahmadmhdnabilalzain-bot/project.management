import {
  createSubmittalRoute,
  listSubmittalsRoute,
  updateSubmittalRoute,
  type LocationChoice,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeSubmittals, submittal, type FakeSubmittals } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/document-control/submittals`;
const RECORD = `${REGISTER}/${submittal().id}`;

const PLOT = '0190c7a1-0000-7000-8000-00000000c001';
const TOWER = '0190c7a1-0000-7000-8000-00000000c002';
const locations: readonly LocationChoice[] = [
  { id: PLOT, code: 'P7', nameEn: 'Plot 7', nameAr: 'القطعة ٧', parentId: null, level: 1 },
  { id: TOWER, code: 'T1', nameEn: 'Tower one', nameAr: null, parentId: PLOT, level: 2 },
];
const TOWER_NAME = 'P7 · Plot 7 / T1 · Tower one';
const inTower = {
  locationNodeId: TOWER,
  location: {
    code: 'T1',
    nameEn: 'Tower one',
    nameAr: null,
    parents: [{ code: 'P7', nameEn: 'Plot 7', nameAr: 'القطعة ٧' }],
  },
};

async function open(server: FakeSubmittals, path: string) {
  const submittals = fakeSubmittals(server);
  await renderApp({
    path,
    permissions: ['submittal:view', 'submittal:create'],
    projects: [TEST_PROJECT],
    apiClient: submittals.client,
  });
  return (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
}

const draft = (changes = {}) =>
  submittal({ state: 'draft', ref: null, reviewSteps: [], actions: ['edit'], ...changes });

describe('the location of a submittal', () => {
  it('is chosen on a new submittal, named with what it is part of', async () => {
    const sent = await open({ records: [], locations }, `${REGISTER}?view=all`);
    await userEvent.click(await screen.findByRole('button', { name: 'New submittal' }));
    const dialog = screen.getByRole('dialog');
    const picker = await within(dialog).findByLabelText('Location');
    await within(picker).findByRole('option', { name: TOWER_NAME });
    await userEvent.type(within(dialog).getByLabelText('Title in English'), 'Tile');
    await userEvent.selectOptions(picker, TOWER_NAME);
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(createSubmittalRoute)[0]?.body).toMatchObject({ locationNodeId: TOWER });
    });
  });

  it('is shown on the record and can be taken off a draft', async () => {
    const sent = await open({ records: [draft(inTower)], locations }, RECORD);
    expect(await screen.findByText(TOWER_NAME)).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    const picker = await within(dialog).findByLabelText('Location');
    expect(picker).toHaveValue(TOWER);
    await userEvent.selectOptions(picker, 'No location');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(updateSubmittalRoute)[0]?.body).toEqual({ locationNodeId: null });
    });
  });

  it('narrows the register and stands on each row', async () => {
    const sent = await open({ records: [submittal(inTower)], locations }, `${REGISTER}?view=all`);
    const table = await screen.findByRole('table');
    expect(await within(table).findByText(TOWER_NAME)).toBeVisible();

    const filter = await screen.findByLabelText('Location');
    await within(filter).findByRole('option', { name: TOWER_NAME });
    await userEvent.selectOptions(filter, TOWER_NAME);

    await waitFor(() => {
      expect(sent(listSubmittalsRoute).at(-1)?.query).toMatchObject({
        'filter[locationNodeId]': TOWER,
      });
    });
  });

  it('stays chosen when the reader moves to another view of the register', async () => {
    const sent = await open({ records: [submittal()], locations }, `${REGISTER}?view=all`);
    await screen.findByRole('option', { name: TOWER_NAME });
    await userEvent.selectOptions(screen.getByLabelText('Location'), TOWER);

    await userEvent.click(screen.getByRole('link', { name: 'Late' }));

    await waitFor(() => {
      expect(sent(listSubmittalsRoute).at(-1)?.query).toMatchObject({
        'filter[review]': 'late',
        'filter[locationNodeId]': TOWER,
      });
    });
    expect(screen.getByLabelText('Location')).toHaveValue(TOWER);
  });

  it('is shown as chosen when the address names one that is not offered', async () => {
    const gone = '0190c7a1-0000-7000-8000-00000000c0ff';
    await open({ records: [], locations }, `${REGISTER}?view=all&location=${gone}`);
    await screen.findByRole('option', { name: TOWER_NAME });

    expect(screen.getByLabelText('Location')).toHaveValue(gone);
  });

  it('offers no picker where the project has no locations', async () => {
    await open({ records: [submittal()] }, `${REGISTER}?view=all`);
    await screen.findByRole('table');

    await waitFor(() => {
      expect(screen.queryByLabelText('Location')).not.toBeInTheDocument();
    });
    // Nor the box it would sit in, which would take a row of the toolbar on a narrow screen.
    const search = screen.getByRole('search');
    expect(search.parentElement?.querySelector(':scope > div:empty')).toBeNull();
  });
});
