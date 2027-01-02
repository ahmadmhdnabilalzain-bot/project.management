import {
  addSampleLogEntryRoute,
  saveMaterialSampleRoute,
  type MaterialSample,
  type MaterialSampleChoices,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { fakeSubmittals, submittal, type FakeSubmittals } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

// The viewer draws on a canvas with a worker; these tests are about everything round it.
vi.mock('../document-control/sheet-viewer', () => ({ SheetViewer: () => null }));

const RECORD = `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${submittal().id}`;
const COMPANY = '01900000-0000-7000-8000-0000000000c1';
const PLACE = '01900000-0000-7000-8000-0000000000a1';

const DRAFT = submittal({
  kind: 'material_sample',
  ref: null,
  state: 'draft',
  reviewSteps: [],
  actions: ['edit', 'submit'],
});

const CHOICES: MaterialSampleChoices = {
  organisations: [{ id: COMPANY, nameEn: 'Gulf Build', nameAr: null }],
  locations: [{ id: PLACE, code: 'TA', nameEn: 'Tower A', nameAr: null, depth: 0 }],
  truncated: false,
};

const SAMPLE: MaterialSample = {
  submittalId: DRAFT.id,
  revisionId: DRAFT.revisionId,
  revisionNo: 1,
  rowVersion: DRAFT.rowVersion,
  sample: {
    categoryCode: 'tiles',
    systemCode: 'architectural_finishes',
    sampleKind: 'physical_sample',
    responsibleOrganisationId: COMPANY,
    materialNameEn: 'Porcelain floor tile',
    materialNameAr: null,
    manufacturer: 'Gulf Ceramics',
    model: 'GC-600',
    colourFinish: null,
    supplierName: null,
    countryOfOrigin: null,
    boqItemRef: null,
    testCertificateExpected: false,
    photosPriceFreeConfirmed: true,
    relatedMasSubmittalId: null,
    replacesSubmittalId: null,
    appliesProjectWide: false,
    usageLocationNodeIds: [PLACE],
  },
  names: {
    responsibleOrganisation: { nameEn: 'Gulf Build', nameAr: null },
    usageLocations: [{ id: PLACE, code: 'TA', nameEn: 'Tower A', nameAr: null }],
    replaces: null,
  },
  actions: ['edit', 'log'],
  log: [],
};

async function open(server: FakeSubmittals, disabledModules: string[] = []) {
  const submittals = fakeSubmittals({ sampleChoices: CHOICES, ...server });
  await renderApp({
    path: RECORD,
    permissions: ['submittal:view', 'submittal:create'],
    apiClient: submittals.client,
    disabledModules,
  });
  return (route: RouteContract) =>
    submittals.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
}

const card = async () => {
  const heading = await screen.findByRole('heading', { level: 2, name: 'Sample' });
  const found = heading.parentElement?.parentElement;
  if (!found) throw new Error('The sample card is not on the page.');
  return found;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the sample on a submittal', () => {
  it('shows_the_details_with_names_not_ids', async () => {
    await open({ records: [DRAFT], sample: SAMPLE });
    const shown = await card();

    expect(await within(shown).findByText('Gulf Ceramics')).toBeInTheDocument();
    expect(within(shown).getByText('Gulf Build')).toBeInTheDocument();
    expect(within(shown).getByText('Tower A')).toBeInTheDocument();
    expect(within(shown).getByText('Confirmed free of prices')).toBeInTheDocument();
    expect(within(shown).getByText('Nothing handed in yet.')).toBeInTheDocument();
  });

  it('tells_the_reviewer_which_approval_it_replaces', async () => {
    await open({
      records: [DRAFT],
      sample: { ...SAMPLE, names: { ...SAMPLE.names, replaces: 'SUB-AAA1-0003' } },
    });
    const shown = await card();

    expect(await within(shown).findByText('Replaces approval')).toBeInTheDocument();
    expect(within(shown).getByText('SUB-AAA1-0003')).toBeInTheDocument();
  });

  it('offers_a_reviewer_nothing_to_change', async () => {
    const theirs = { ...SAMPLE, actions: [] };
    await open({ records: [submittal({ kind: 'material_sample' })], sample: theirs });
    const shown = await card();

    await within(shown).findByText('Gulf Ceramics');
    expect(within(shown).queryByRole('button')).not.toBeInTheDocument();
  });

  it('asks_for_the_details_of_a_draft_that_has_none_and_checks_them', async () => {
    const sent = await open({ records: [DRAFT] });

    await userEvent.click(await screen.findByRole('button', { name: 'Add sample details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add sample details' });
    await within(dialog).findByRole('option', { name: 'Gulf Build' });
    // Either language names the material, so neither field alone is required.
    expect(within(dialog).getByRole('textbox', { name: /name in English/ })).not.toBeRequired();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(within(dialog).getAllByText('Enter this.').length).toBeGreaterThan(3);
    expect(sent(saveMaterialSampleRoute)).toEqual([]);
  });

  it('says_that_an_amount_is_not_allowed_rather_than_that_a_field_is_empty', async () => {
    const sent = await open({ records: [DRAFT], sample: SAMPLE });

    await userEvent.click(await screen.findByRole('button', { name: 'Record a hand-in' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a hand-in' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^What/ }), 'AED 45 tile');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(within(dialog).getByText('Leave out prices and amounts.')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Enter this.')).toHaveLength(2);
    expect(sent(addSampleLogEntryRoute)).toEqual([]);
  });

  it('saves_the_whole_of_the_details_on_the_version_of_the_record', async () => {
    const sent = await open({ records: [DRAFT], sample: SAMPLE });

    await userEvent.click(await screen.findByRole('button', { name: 'Edit sample details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit sample details' });
    const model = await within(dialog).findByRole('textbox', { name: /^Model/ });
    await userEvent.clear(model);
    await userEvent.type(model, 'GC-700');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'The whole project' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(sent(saveMaterialSampleRoute)).toMatchObject([
      {
        ifMatch: DRAFT.rowVersion,
        body: { model: 'GC-700', appliesProjectWide: true, usageLocationNodeIds: [] },
      },
    ]);
  });

  it('shows_a_ticked_place_that_is_gone_and_lets_it_be_removed', async () => {
    const gone = { ...CHOICES, locations: [] };
    const sent = await open({ records: [DRAFT], sample: SAMPLE, sampleChoices: gone });

    await userEvent.click(await screen.findByRole('button', { name: 'Edit sample details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit sample details' });
    const place = await within(dialog).findByRole('checkbox', {
      name: 'Tower A (no longer available)',
    });
    expect(place).toBeChecked();
    await userEvent.click(place);
    expect(place).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'The whole project' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(saveMaterialSampleRoute)).toMatchObject([{ body: { usageLocationNodeIds: [] } }]);
    });
  });

  it('saves_on_the_version_of_the_sample_it_shows', async () => {
    // The page's record is newer than the sample in the form: a save must not write over it.
    const older = { ...SAMPLE, rowVersion: DRAFT.rowVersion - 1 };
    const sent = await open({ records: [DRAFT], sample: older });

    await userEvent.click(await screen.findByRole('button', { name: 'Edit sample details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit sample details' });
    await within(dialog).findByRole('option', { name: 'Gulf Build' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(saveMaterialSampleRoute)).toMatchObject([{ ifMatch: older.rowVersion }]);
    });
  });

  it('records_where_the_physical_sample_is', async () => {
    const sent = await open({ records: [DRAFT], sample: SAMPLE });

    await userEvent.click(await screen.findByRole('button', { name: 'Record a hand-in' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a hand-in' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^What/ }), 'Two tiles');
    await userEvent.type(within(dialog).getByRole('textbox', { name: /^Where/ }), 'Site office');
    await userEvent.type(within(dialog).getByLabelText(/^Date/), '2027-01-04');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(addSampleLogEntryRoute)).toMatchObject([
        { body: { description: 'Two tiles', location: 'Site office', receivedOn: '2027-01-04' } },
      ]);
    });
  });

  it('is_not_shown_while_the_module_is_off', async () => {
    await open({ records: [DRAFT], sample: SAMPLE }, ['samples']);

    await screen.findByRole('heading', { level: 2, name: 'Details' });
    expect(screen.queryByRole('heading', { name: 'Sample' })).not.toBeInTheDocument();
  });
});
