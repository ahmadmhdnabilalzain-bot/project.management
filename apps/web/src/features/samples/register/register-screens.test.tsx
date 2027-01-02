import {
  addCustodyEventRoute,
  type ApprovedSampleDetail,
  type CustodyLog,
  getApprovedSampleChoicesRoute,
  getApprovedSampleRoute,
  listApprovedSamplesRoute,
  listCustodyEventsRoute,
  saveApprovedSampleAreasRoute,
  withdrawApprovedSampleRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../api/client';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';

const REGISTER = `/projects/${TEST_PROJECT.projectId}/samples`;
const ID = '0190c7a1-0000-7000-8000-0000000000a1';
const TOWER_A = '0190c7a1-0000-7000-8000-0000000000b1';
const TOWER_B = '0190c7a1-0000-7000-8000-0000000000b2';
const HOLDER = '0190c7a1-0000-7000-8000-0000000000c1';

const company = (nameEn: string, nameAr: string | null = null) => ({ nameEn, nameAr });

const VERSION = {
  versionNo: 1,
  revisionNo: 1,
  outcome: 'approved',
  outcomeLetter: 'A',
  approvedAt: '2027-01-02T08:00:00+00:00',
  approvedBy: company('Gulf Design'),
  materialNameEn: 'Porcelain floor tile',
  materialNameAr: 'بلاط بورسلان',
  manufacturer: 'Gulf Ceramics',
  model: 'GC-600 Matt',
  colourFinish: null,
  supplierName: null,
  boqItemRef: null,
  countryOfOrigin: null,
  specSection: '09 30 00',
} as const;

const ENTRY: ApprovedSampleDetail = {
  id: ID,
  submittalId: '0190c7a1-0000-7000-8000-0000000000d1',
  ref: 'SUB-MT1-0001',
  status: 'current',
  categoryCode: 'tiles',
  disciplineCode: 'ARC',
  systemCode: 'architectural_finishes',
  responsibleOrganisation: company('Gulf Build'),
  appliesProjectWide: false,
  locations: [{ id: TOWER_A, code: 'TA', nameEn: 'Tower A', nameAr: null }],
  replaces: null,
  supersededBy: null,
  withdrawnReason: null,
  endedByRejection: false,
  withdrawnAt: null,
  custody: null,
  current: VERSION,
  rowVersion: 3,
  versions: [VERSION],
  actions: ['edit', 'withdraw', 'custody'],
  canOpenSubmittal: false,
};

const CHOICES = {
  companies: [{ id: HOLDER, nameEn: 'Gulf Design', nameAr: null }],
  locations: [
    { id: TOWER_A, code: 'TA', nameEn: 'Tower A', nameAr: null, depth: 0 },
    { id: TOWER_B, code: 'TB', nameEn: 'Tower B', nameAr: null, depth: 0 },
  ],
  truncated: false,
};

async function open(
  path: string,
  server: { entry?: ApprovedSampleDetail; custody?: CustodyLog['data'] } = {},
  language: 'en' | 'ar' = 'en',
) {
  const entry = server.entry ?? ENTRY;
  const answers = new Map<string, unknown>([
    [listApprovedSamplesRoute.operationId, { data: [entry], next: null }],
    [getApprovedSampleRoute.operationId, entry],
    [getApprovedSampleChoicesRoute.operationId, CHOICES],
    [listCustodyEventsRoute.operationId, { data: server.custody ?? [] }],
    [addCustodyEventRoute.operationId, { data: [] }],
    [withdrawApprovedSampleRoute.operationId, entry],
    [saveApprovedSampleAreasRoute.operationId, entry],
  ]);
  const call = vi.fn((route: RouteContract) =>
    Promise.resolve({ status: 200, data: answers.get(route.operationId) }),
  );
  const app = await renderApp({
    path,
    language,
    permissions: ['approved_sample:view'],
    apiClient: { call, file: vi.fn() } as unknown as ApiClient,
  });
  const sent = (route: RouteContract) =>
    (call.mock.calls as unknown as [RouteContract, Record<string, unknown>][])
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

const record = `${REGISTER}/${ID}`;

describe('the register of approved samples', () => {
  it('lists_each_approval_with_its_material_place_and_standing', async () => {
    await open(REGISTER);

    const row = await screen.findByRole('row', { name: /SUB-MT1-0001/ });
    for (const text of [
      'Porcelain floor tile',
      'Gulf Ceramics',
      'Tower A',
      'Current',
      'Code A · Approved',
    ]) {
      expect(row).toHaveTextContent(text);
    }
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });

  it('narrows_by_text_standing_and_place_in_the_address', async () => {
    const { sent } = await open(REGISTER);
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Search' }), 'gulf');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    await userEvent.selectOptions(screen.getByLabelText('Standing'), 'Withdrawn');
    await userEvent.selectOptions(
      await screen.findByLabelText('Place'),
      await screen.findByRole('option', { name: 'TB · Tower B' }),
    );

    await waitFor(() => {
      expect(sent(listApprovedSamplesRoute).at(-1)?.['query']).toMatchObject({
        q: 'gulf',
        status: 'withdrawn',
        locationNodeId: TOWER_B,
      });
    });
  });

  it('reads_in_arabic', async () => {
    await open(REGISTER, {}, 'ar');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'العينات المعتمدة' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('بلاط بورسلان')).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });
});

describe('one approved sample', () => {
  it('shows_what_was_approved_and_where_the_sample_is', async () => {
    await open(record, {
      custody: [
        {
          id: '0190c7a1-0000-7000-8000-0000000000e1',
          seq: 1,
          eventKind: 'moved',
          placeKind: 'sample_room',
          placeText: 'Shelf B2',
          placeLocationNodeId: null,
          holder: company('Gulf Design'),
          note: 'Two tiles',
          recordedAt: '2027-01-03T08:00:00+00:00',
        },
      ],
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Porcelain floor tile' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Code A, revision 1')).toBeInTheDocument();
    expect(await screen.findByText(/Shelf B2/)).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('says_who_approved_with_which_code_the_country_by_name_and_no_seconds', async () => {
    const approved = {
      ...VERSION,
      outcome: 'approved_with_comments',
      outcomeLetter: 'B',
      countryOfOrigin: 'IT',
    } as const;
    await open(record, {
      entry: { ...ENTRY, current: approved, versions: [approved] },
      custody: [
        {
          id: '0190c7a1-0000-7000-8000-0000000000e1',
          seq: 1,
          eventKind: 'moved',
          placeKind: 'sample_room',
          placeText: 'Shelf B2',
          placeLocationNodeId: null,
          holder: company('Gulf Design'),
          note: null,
          recordedAt: '2027-01-03T08:05:09+00:00',
        },
      ],
    });

    expect(await screen.findByText('Code B · Approved with comments')).toBeInTheDocument();
    expect(screen.getByText('Italy')).toBeInTheDocument();
    expect(screen.getByText('Country of origin')).toBeInTheDocument();
    expect(await screen.findByText(/12:05/)).toBeInTheDocument();
    expect(screen.queryByText(/12:05:09/)).not.toBeInTheDocument();
  });

  it('links_to_the_submittal_only_for_who_may_read_it', async () => {
    const name = 'Open the submittal';
    const first = await open(record);
    await screen.findByText('Nothing recorded yet.');
    expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    first.unmount();

    await open(record, { entry: { ...ENTRY, canOpenSubmittal: true } });

    expect(await screen.findByRole('link', { name })).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${ENTRY.submittalId}`,
    );
  });

  it('keeps_a_reason_in_the_other_language_beside_its_label', async () => {
    await open(
      record,
      {
        entry: {
          ...ENTRY,
          status: 'withdrawn',
          actions: [],
          withdrawnReason: 'The maker stopped the range.',
        },
      },
      'ar',
    );

    const reason = await screen.findByText('The maker stopped the range.');
    expect(reason.tagName).toBe('BDI');
    expect(reason.closest('[dir="auto"]')).toBeNull();
  });

  it('says_that_a_later_rejection_ended_the_approval', async () => {
    const entry = { ...ENTRY, status: 'withdrawn' as const, actions: [], endedByRejection: true };
    await open(record, { entry });

    expect(await screen.findByText('A later revision was rejected.')).toBeInTheDocument();
  });

  it('offers_only_what_the_server_lists', async () => {
    await open(record, { entry: { ...ENTRY, actions: [] } });

    await screen.findByText('Nothing recorded yet.');
    for (const name of ['Change places', 'Withdraw approval', 'Record a move']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('says_why_an_approval_no_longer_stands', async () => {
    await open(record, {
      entry: {
        ...ENTRY,
        status: 'superseded',
        actions: [],
        supersededBy: { id: TOWER_B, ref: 'SUB-MT1-0002' },
      },
    });

    expect(await screen.findByRole('link', { name: 'SUB-MT1-0002' })).toBeInTheDocument();
    expect(screen.getByText('Replaced')).toBeInTheDocument();
  });

  it('records_a_move_and_asks_for_what_is_missing', async () => {
    const { sent } = await open(record);
    await userEvent.click(await screen.findByRole('button', { name: 'Record a move' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a move' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(sent(addCustodyEventRoute)).toEqual([]);

    await userEvent.selectOptions(within(dialog).getByLabelText(/^Kind of place/), 'Sample room');
    await userEvent.type(within(dialog).getByLabelText(/^Where exactly/), 'Shelf B2');
    await within(dialog).findByRole('option', { name: 'Gulf Design' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Held by/), 'Gulf Design');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(addCustodyEventRoute)).toMatchObject([
        {
          body: {
            eventKind: 'moved',
            placeKind: 'sample_room',
            placeText: 'Shelf B2',
            holderOrganisationId: HOLDER,
            note: null,
          },
        },
      ]);
    });
  });

  it('asks_for_no_place_once_the_sample_is_gone', async () => {
    const { sent } = await open(record);
    await userEvent.click(await screen.findByRole('button', { name: 'Record a move' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a move' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^What happened/), 'Lost');
    expect(within(dialog).queryByLabelText(/^Where exactly/)).not.toBeInTheDocument();
    await within(dialog).findByRole('option', { name: 'Gulf Design' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Held by/), 'Gulf Design');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(addCustodyEventRoute)).toMatchObject([
        { body: { eventKind: 'lost', placeKind: null, placeText: null } },
      ]);
    });
  });

  it('withdraws_on_the_version_read_with_a_reason', async () => {
    const { sent } = await open(record);
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw approval' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw approval' });
    const reason = within(dialog).getByLabelText(/^Reason/);
    await userEvent.type(reason, 'Short');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Withdraw approval' }));
    expect(sent(withdrawApprovedSampleRoute)).toEqual([]);

    await userEvent.clear(reason);
    await userEvent.type(reason, 'The maker stopped the range.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Withdraw approval' }));

    await waitFor(() => {
      expect(sent(withdrawApprovedSampleRoute)).toMatchObject([
        { ifMatch: 3, body: { reason: 'The maker stopped the range.' } },
      ]);
    });
  });

  it('lets_a_place_that_is_gone_be_removed', async () => {
    const gone = '0190c7a1-0000-7000-8000-0000000000b9';
    const entry = {
      ...ENTRY,
      locations: [{ id: gone, code: 'TZ', nameEn: 'Tower Z', nameAr: null }],
    };
    const { sent } = await open(record, { entry });
    await userEvent.click(await screen.findByRole('button', { name: 'Change places' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change places' });

    await userEvent.click(
      await within(dialog).findByRole('checkbox', { name: 'Tower Z (no longer available)' }),
    );
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Tower B' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(saveApprovedSampleAreasRoute)).toMatchObject([
        { body: { locationNodeIds: [TOWER_B] } },
      ]);
    });
  });

  it('changes_the_places_and_never_to_none', async () => {
    const { sent } = await open(record);
    await userEvent.click(await screen.findByRole('button', { name: 'Change places' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change places' });
    const towerA = await within(dialog).findByRole('checkbox', { name: 'Tower A' });
    await userEvent.click(towerA);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose at least one place');
    expect(sent(saveApprovedSampleAreasRoute)).toEqual([]);

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Tower B' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(sent(saveApprovedSampleAreasRoute)).toMatchObject([
        { ifMatch: 3, body: { appliesProjectWide: false, locationNodeIds: [TOWER_B] } },
      ]);
    });
  });
});
