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
  placesTruncated: false,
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
  retiredReason: null,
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
  /** Answers the list itself, per call, in place of `rows`. */
  readonly list?: (query: Record<string, unknown>) => Promise<unknown>;
  readonly locations?: ResponsibilityDirectory['locations'];
  /** The places a search finds, where the directory leaves places out. */
  readonly found?: ResponsibilityDirectory['locations'];
}

function fakeApi({
  mayEdit = true,
  oversees = true,
  rows = ROWS,
  listFails = false,
  writeFails,
  list,
  locations,
  found,
}: FakeOptions = {}) {
  const calls: { route: RouteContract; options: CallOptions }[] = [];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    calls.push({ route, options });
    if (route === getResponsibilityDirectoryRoute) {
      const names = directory(mayEdit, oversees);
      const search = (options.query as { placeSearch?: string } | undefined)?.placeSearch;
      const listed = locations ? { ...names, locations } : names;
      return Promise.resolve({
        status: 200,
        data: !found
          ? listed
          : search
            ? { ...listed, locations: found }
            : { ...listed, truncated: true, placesTruncated: true },
      });
    }
    if (route === listResponsibilityRoute) {
      if (list) return list(options.query ?? {});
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

  it('does not say that nothing is on record when a choice shows nothing', async () => {
    await open({ list: (query) => page(query['status'] === 'retired' ? [] : ROWS) });
    const user = userEvent.setup();

    await user.selectOptions(await screen.findByLabelText('Entries'), 'retired');

    expect(await screen.findByText('No entry matches this choice.')).toBeInTheDocument();
    expect(screen.queryByText('No entry is on record.')).toBeNull();
  });

  it('sends nothing when an entry is saved unchanged', async () => {
    const api = await open();
    const user = userEvent.setup();

    const [first] = await screen.findAllByRole('button', { name: /^Change / });
    if (!first) throw new Error('No entry to change.');
    await user.click(first);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.calls.filter((call) => call.route === changeResponsibilityRoute)).toEqual([]);
  });

  it('names each button in Arabic with the word that is on it', async () => {
    await open({}, 'ar');

    const buttons = await screen.findAllByRole('button', { name: /^تعديل / });

    expect(buttons[0]).toHaveTextContent('تعديل');
  });

  it('finds a place that is not in the list, and keeps the one chosen', async () => {
    const api = await open({ found: [place(77, 'Roof plant', null)] });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add an entry' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('option', { name: 'Roof plant' })).toBeNull();

    await user.type(dialog.getByLabelText('Find a place'), 'roof{Enter}');

    expect(await dialog.findByRole('option', { name: 'Roof plant' })).toBeInTheDocument();
    await user.selectOptions(dialog.getByLabelText('Zone'), id(77));
    await user.clear(dialog.getByLabelText('Find a place'));
    await user.click(dialog.getByRole('button', { name: 'Find' }));
    expect(dialog.getByLabelText('Zone')).toHaveValue(id(77));
    expect(dialog.getByRole('option', { name: 'Roof plant' })).toBeInTheDocument();
    expect(api.calls.filter((call) => call.route === createResponsibilityRoute)).toEqual([]);
  });

  it('offers no search for places where all of them are listed', async () => {
    await open();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Add an entry' }));

    expect(screen.queryByLabelText('Find a place')).toBeNull();
  });

  it('is in Arabic, with the Arabic names', async () => {
    await open({}, 'ar');

    await screen.findByRole('heading', { level: 1, name: 'المسؤوليات' });
    expect(await screen.findByText('التكييف')).toBeInTheDocument();
    expect(within(rowOf('التكييف')).getByText('أيرونبارك للمقاولات')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});

const page = (data: readonly unknown[], nextCursor: string | null = null) =>
  Promise.resolve({ status: 200, data: { data, page: { limit: 50, nextCursor } } });

const down = () =>
  Promise.reject(new ApiError({ code: 'INTERNAL', message: 'no', status: 500, operation: 'list' }));

const place = (n: number, nameEn: string, parent: number | null) => ({
  ...item(n, `L${String(n)}`, nameEn, nameEn),
  parentId: parent === null ? null : id(parent),
});

describe('telling entries apart', () => {
  const locations = [
    place(40, 'Tower A', null),
    place(41, 'Tower B', null),
    place(42, 'Level 3', 40),
    place(43, 'Level 3', 41),
  ];
  const rows = [row(1, { lbsNodeId: id(42) }), row(2, { lbsNodeId: id(43) }), row(3)];

  it('writes a place with what it stands in, in the list and when choosing', async () => {
    await open({ rows, locations });
    const user = userEvent.setup();

    expect(await screen.findByText('Tower A / Level 3')).toBeInTheDocument();
    expect(screen.getByText('Tower B / Level 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add an entry' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('option', { name: 'Tower B / Level 3' })).toBeInTheDocument();
  });

  it('calls the zone of an entry for the whole project by its name', async () => {
    await open({ rows: [row(3)] });

    expect(await screen.findByText('Every zone')).toBeInTheDocument();
  });

  it('gives the buttons of each entry their own name', async () => {
    await open({ rows, locations });
    await screen.findByText('Tower A / Level 3');

    const names = screen
      .getAllByRole('button', { name: /^Change / })
      .map((button) => button.getAttribute('aria-label'));

    expect(new Set(names).size).toBe(rows.length);
    expect(names).toContain('Change Air conditioning, Tower A / Level 3, Takes the blockers');
  });

  it('shows why a retired entry was retired', async () => {
    const retired = row(4, { status: 'retired', retiredReason: 'Package closed' });
    await open({ list: (query) => page(query['status'] === 'retired' ? [retired] : ROWS) });
    const user = userEvent.setup();
    await screen.findByText('Facade');

    await user.selectOptions(screen.getByLabelText('Entries'), 'retired');

    expect(await screen.findByText('Package closed')).toBeInTheDocument();
  });
});

describe('while a list is read', () => {
  it('keeps the filters while another view loads and when it fails', async () => {
    let fail: () => void = () => undefined;
    await open({
      list: (query) =>
        query['status'] === 'retired'
          ? new Promise((_resolve, reject) => {
              fail = () => {
                reject(
                  new ApiError({ code: 'INTERNAL', message: 'no', status: 400, operation: 'list' }),
                );
              };
            })
          : page(ROWS),
    });
    const user = userEvent.setup();
    await screen.findByText('Facade');

    await user.selectOptions(screen.getByLabelText('Entries'), 'retired');
    expect(screen.getByLabelText('Entries')).toHaveValue('retired');
    fail();

    expect(await screen.findByText('The entries could not be loaded.')).toBeInTheDocument();
    expect(screen.getByLabelText('Entries')).toHaveValue('retired');
  });

  it('says so when the next page cannot be read', async () => {
    await open({ list: (query) => (query['cursor'] ? down() : page(ROWS, 'next')) });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('No more entries could be loaded.')).toBeInTheDocument();
    expect(screen.getByText('Facade')).toBeInTheDocument();
  });
});

describe('after a change', () => {
  const add = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Add an entry' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText(/Purpose/), 'blocker_holder');
    await user.selectOptions(dialog.getByLabelText(/Trade or work package/), `trade:${id(10)}`);
    await user.selectOptions(dialog.getByLabelText(/Company/), id(2));
    await user.click(dialog.getByRole('button', { name: 'Add' }));
    await vi.waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  };

  it('reads the list again, and adds the same entry once more under a new key', async () => {
    const { calls } = await open();
    const user = userEvent.setup();
    await screen.findByText('Facade');
    const reads = written(calls, listResponsibilityRoute).length;

    await add(user);
    await vi.waitFor(() => {
      expect(written(calls, listResponsibilityRoute).length).toBeGreaterThan(reads);
    });
    await add(user);

    const [first, second] = written(calls, createResponsibilityRoute);
    expect(second?.idempotencyKey).toBeTruthy();
    expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
  });

  it('does not let an overtaken edit be saved again', async () => {
    const stale = new ApiError({
      code: 'STALE_VERSION',
      message: 'moved',
      operation: 'change',
      status: 412,
    });
    await open({ writeFails: stale });
    const user = userEvent.setup();
    await screen.findByText('Facade');
    await user.click(within(rowOf('Facade')).getByRole('button', { name: /Change/ }));
    const dialog = within(screen.getByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText(/Company/), id(1));

    await user.click(dialog.getByRole('button', { name: 'Save' }));

    expect(await dialog.findByText(/Somebody changed this entry first/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
