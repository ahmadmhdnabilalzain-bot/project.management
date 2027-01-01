import {
  changeResponsibilityRoute,
  createResponsibilityRoute,
  getResponsibilityDirectoryRoute,
  listResponsibilityRoute,
  type ResponsibilityDirectory,
  retireResponsibilityRoute,
  type RouteContract,
} from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CallOptions } from '../../api/client';
import { ApiError } from '../../api/errors';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-ids';
import { renderApp } from '../../test/render-app';

const path = `/projects/${TEST_PROJECT.projectId}/responsibility`;
const id = (n: number) => `0190c7a1-0000-7000-8000-0000000c${String(n).padStart(4, '0')}`;

const company = (n: number, partyType: string, nameEn: string, nameAr: string) => ({
  participantId: id(n),
  organisationId: id(100 + n),
  partyType,
  nameEn,
  nameAr,
  canBeNamed: true,
});

const item = (n: number, code: string, nameEn: string, nameAr: string) => ({
  id: id(n),
  code,
  nameEn,
  nameAr,
  canBeChosen: true,
});

const directory = (mayEdit: boolean, oversees = true): ResponsibilityDirectory => ({
  me: { organisationId: id(101), oversees, mayEdit },
  companies: [
    company(1, 'main_contractor', 'Ironbark Contracting', 'أيرونبارك للمقاولات'),
    company(2, 'lead_consultant', 'Alder and Finch', 'ألدر وفينش'),
  ],
  trades: [item(10, 'HVAC', 'Air conditioning', 'التكييف')],
  packages: [item(20, 'WP-FACADE', 'Facade', 'الواجهات')],
  locations: [{ ...item(30, 'B1', 'Basement', 'القبو'), parentId: null }],
  truncated: false,
});

const row = (n: number, extra: Record<string, unknown> = {}) => ({
  id: id(200 + n),
  projectId: TEST_PROJECT.projectId,
  kind: 'blocker_holder' as const,
  tradeId: id(10),
  wbsNodeId: null,
  lbsNodeId: null,
  responsibleParticipantId: id(1),
  responsibleOrgId: id(101),
  note: null,
  status: 'active' as const,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  rowVersion: 4,
  ...extra,
});

const ROWS = [
  row(1),
  row(2, {
    kind: 'default_reviewer',
    tradeId: null,
    wbsNodeId: id(20),
    lbsNodeId: id(30),
    responsibleParticipantId: id(2),
    note: 'Ring before 9',
  }),
];

interface FakeOptions {
  readonly mayEdit?: boolean;
  readonly oversees?: boolean;
  readonly rows?: readonly ReturnType<typeof row>[];
  readonly listFails?: boolean;
  readonly writeFails?: ApiError;
}

function fakeApi({
  mayEdit = true,
  oversees = true,
  rows = ROWS,
  listFails = false,
  writeFails,
}: FakeOptions = {}) {
  const calls: { route: RouteContract; options: CallOptions }[] = [];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    calls.push({ route, options });
    if (route === getResponsibilityDirectoryRoute) {
      return Promise.resolve({ status: 200, data: directory(mayEdit, oversees) });
    }
    if (route === listResponsibilityRoute) {
      return listFails
        ? Promise.reject(
            new ApiError({ code: 'INTERNAL', message: 'no', status: 500, operation: 'list' }),
          )
        : Promise.resolve({
            status: 200,
            data: { data: rows, page: { limit: 50, nextCursor: null } },
          });
    }
    if (writeFails) return Promise.reject(writeFails);
    return Promise.resolve({
      status: route === createResponsibilityRoute ? 201 : 200,
      data: row(9),
    });
  });
  return { calls, client: { call: call as never, file: vi.fn() } };
}

const open = async (options: FakeOptions = {}, language: 'en' | 'ar' = 'en') => {
  const api = fakeApi(options);
  const app = await renderApp({
    path,
    language,
    permissions: ['responsibility:view'],
    apiClient: api.client,
  });
  return { ...api, ...app };
};

const written = (calls: ReturnType<typeof fakeApi>['calls'], route: RouteContract) =>
  calls.filter((call) => call.route === route).map((call) => call.options);

const rowOf = (text: string) => screen.getByText(text).closest('tr') as HTMLElement;

describe('who answers for what', () => {
  it('names the company for each trade and work package, and the place', async () => {
    await open();

    await screen.findByRole('heading', { level: 1, name: 'Responsibilities' });
    expect(await screen.findByText('Air conditioning')).toBeInTheDocument();
    const trade = within(rowOf('Air conditioning'));
    expect(trade.getByText('Takes the blockers')).toBeInTheDocument();
    expect(trade.getByText('Ironbark Contracting')).toBeInTheDocument();
    const facade = within(rowOf('Facade'));
    expect(facade.getByText('Reviews by default')).toBeInTheDocument();
    expect(facade.getByText('Alder and Finch')).toBeInTheDocument();
    expect(facade.getByText('Basement')).toBeInTheDocument();
    expect(facade.getByText('Ring before 9')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('asks for the entries in use, and for retired ones or one purpose when chosen', async () => {
    const { calls } = await open();
    await screen.findByText('Air conditioning');
    const user = userEvent.setup();
    const asked = () => written(calls, listResponsibilityRoute).at(-1)?.query;

    expect(asked()).toMatchObject({ status: 'active' });
    await user.selectOptions(screen.getByLabelText('Entries'), 'retired');
    await user.selectOptions(screen.getByLabelText('Purpose'), 'escalation_contact');

    await vi.waitFor(() => {
      expect(asked()).toMatchObject({ status: 'retired', kind: 'escalation_contact' });
    });
  });

  it('offers no change to a person who may only read, and says what is shown', async () => {
    await open({ mayEdit: false, oversees: false });
    await screen.findByText('Air conditioning');

    expect(screen.queryByRole('button', { name: /Add|Change|Retire/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Only the entries that name your company/)).toBeInTheDocument();
  });

  it('adds an entry for one trade at one place', async () => {
    const { calls } = await open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add an entry' }));
    const dialog = within(screen.getByRole('dialog'));

    await user.click(dialog.getByRole('button', { name: 'Add' }));
    expect(written(calls, createResponsibilityRoute)).toHaveLength(0);
    expect(dialog.getAllByText('Choose one.').length).toBeGreaterThan(0);

    await user.selectOptions(dialog.getByLabelText(/Purpose/), 'escalation_contact');
    await user.selectOptions(dialog.getByLabelText(/Trade or work package/), `trade:${id(10)}`);
    await user.selectOptions(dialog.getByLabelText(/Zone/), id(30));
    await user.selectOptions(dialog.getByLabelText(/Company/), id(2));
    await user.type(dialog.getByLabelText(/Note/), ' Out of hours ');
    await user.click(dialog.getByRole('button', { name: 'Add' }));

    await vi.waitFor(() => {
      expect(written(calls, createResponsibilityRoute)).toHaveLength(1);
    });
    expect(written(calls, createResponsibilityRoute)[0]).toMatchObject({
      params: { projectId: TEST_PROJECT.projectId },
      body: {
        kind: 'escalation_contact',
        tradeId: id(10),
        lbsNodeId: id(30),
        responsibleParticipantId: id(2),
        note: 'Out of hours',
      },
    });
    expect(written(calls, createResponsibilityRoute)[0]?.idempotencyKey).toBeTruthy();
  });

  it('changes the company and clears the note of an entry, against the version read', async () => {
    const { calls } = await open();
    const user = userEvent.setup();
    await screen.findByText('Facade');
    await user.click(within(rowOf('Facade')).getByRole('button', { name: /Change/ }));
    const dialog = within(screen.getByRole('dialog'));

    await user.selectOptions(dialog.getByLabelText(/Company/), id(1));
    await user.clear(dialog.getByLabelText(/Note/));
    await user.click(dialog.getByRole('button', { name: 'Save' }));

    await vi.waitFor(() => {
      expect(written(calls, changeResponsibilityRoute)[0]).toMatchObject({
        params: { rowId: id(202) },
        body: { responsibleParticipantId: id(1), note: null },
        ifMatch: 4,
      });
    });
  });

  it('retires an entry only with a reason', async () => {
    const { calls } = await open();
    const user = userEvent.setup();
    await screen.findByText('Facade');
    await user.click(within(rowOf('Facade')).getByRole('button', { name: /Retire/ }));
    const dialog = within(screen.getByRole('dialog'));

    await user.click(dialog.getByRole('button', { name: 'Retire' }));
    expect(written(calls, retireResponsibilityRoute)).toHaveLength(0);
    await user.type(dialog.getByLabelText(/Reason/), 'Package closed');
    await user.click(dialog.getByRole('button', { name: 'Retire' }));

    await vi.waitFor(() => {
      expect(written(calls, retireResponsibilityRoute)[0]).toMatchObject({
        params: { rowId: id(202) },
        body: { reason: 'Package closed' },
        ifMatch: 4,
      });
    });
  });

  it('keeps the dialog and says why when a company is already on record there', async () => {
    const taken = new ApiError({
      code: 'RESPONSIBILITY_SCOPE_TAKEN',
      message: 'taken',
      operation: 'create',
      status: 422,
    });
    await open({ writeFails: taken });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add an entry' }));
    const dialog = within(screen.getByRole('dialog'));

    await user.selectOptions(dialog.getByLabelText(/Purpose/), 'blocker_holder');
    await user.selectOptions(dialog.getByLabelText(/Trade or work package/), `trade:${id(10)}`);
    await user.selectOptions(dialog.getByLabelText(/Company/), id(2));
    await user.click(dialog.getByRole('button', { name: 'Add' }));

    expect(
      await dialog.findByText(/already on record for this work and place/),
    ).toBeInTheDocument();
  });

  it('says so when nothing is on record, and when the list cannot be read', async () => {
    const { unmount } = await open({ rows: [] });
    expect(await screen.findByText('No entry is on record.')).toBeInTheDocument();
    unmount();

    await open({ listFails: true });
    expect(await screen.findByText('The entries could not be loaded.')).toBeInTheDocument();
  });

  it('is in Arabic, with the Arabic names', async () => {
    await open({}, 'ar');

    await screen.findByRole('heading', { level: 1, name: 'المسؤوليات' });
    expect(await screen.findByText('التكييف')).toBeInTheDocument();
    expect(within(rowOf('التكييف')).getByText('أيرونبارك للمقاولات')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});
