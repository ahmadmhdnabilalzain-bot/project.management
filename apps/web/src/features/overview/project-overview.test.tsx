import {
  getProgressOverviewRoute,
  getProjectContractDatesRoute,
  getStageRoute,
  listDrawingsRoute,
  listMeetingsRoute,
  listSubmittalsRoute,
  type DrawingPage,
  type ProgressOverview,
  type RouteContract,
  type SubmittalDetail,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, CallOptions } from '../../api/client';
import { refusal, TEST_ORGANISATION_ID, TEST_PROJECT } from '../../test/fake-api';
import { reviewStep, submittal } from '../../test/fake-submittals';
import { renderApp } from '../../test/render-app';

// The project front page: figures from what the server answers, and nothing else.

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const path = `/projects/${TEST_PROJECT.projectId}`;
const ALL = [
  'submittal:view',
  'drawing:view',
  'progress:view',
  'project_stage:view',
  'contract:view',
  'meeting:view',
];

const mine = submittal({
  id: id('0f001'),
  titleEn: 'Porcelain floor tile',
  reviewSteps: [
    reviewStep({ organisationId: TEST_ORGANISATION_ID, dueAt: '2020-01-01T00:00:00.000Z' }),
  ],
});
const theirs = submittal({
  id: id('0f002'),
  ref: 'MT-SHD-AR-021',
  titleEn: 'Toilet block layout',
  reviewSteps: [reviewStep({ dueAt: '2020-01-01T00:00:00.000Z' })],
});
const approved = submittal({
  id: id('0f003'),
  ref: 'MT-MAS-AR-009',
  state: 'approved',
  titleEn: 'Door hardware',
  reviewSteps: [],
});

const drawings = (nextCursor: string | null): DrawingPage => ({
  data: [
    {
      id: id('0d001'),
      ref: 'MT-AR-L05-202',
      titleEn: 'Level 5 toilet core',
      titleAr: 'دورات مياه الطابق الخامس',
      disciplineCode: 'AR',
      drawingType: 'shop_drawing',
      phase: null,
      locationNodeId: null,
      originatorOrgId: TEST_ORGANISATION_ID,
      originatorName: 'Gulf Build',
      status: 'published',
      sheetNumber: null,
      currentRevision: {
        id: id('0d101'),
        code: 'C02',
        statusCode: null,
        publishedAt: '2026-12-12T06:00:00.000Z',
      },
      rowVersion: 1,
      updatedAt: '2026-12-12T06:00:00.000Z',
      actions: [],
    },
  ],
  page: { limit: 200, nextCursor },
});

const meeting = (date: string, tail: string) => ({
  id: id(tail),
  seriesId: id('0b000'),
  ref: `MT-MOM-${tail}`,
  sequenceNo: 1,
  date,
  scheduledAt: `${date}T06:00:00.000Z`,
  status: 'held' as const,
  needsMove: false,
  cancelReason: null,
  venueText: null,
  onlineLink: null,
  chairOrganisationId: TEST_ORGANISATION_ID,
  rowVersion: 1,
});

/** The person's seat on the project: it decides which page they are given. */
const seat = (partyType: string) => [{ ...TEST_PROJECT, partyType }];
const tiles = async () => {
  const list = await screen.findByRole('list', { name: 'Project figures' });
  return within(list)
    .getAllByRole('link')
    .map((link) => link.querySelector('span')?.textContent ?? '');
};

const figures = (certifiedBp: number | null) => ({
  certifiedBp,
  claimedBp: 4200,
  plannedBp: null,
  svPoints: null,
  adherenceBp: null,
  band: null,
});
const progress = (certifiedBp: number | null): ProgressOverview => ({
  asOf: '2026-12-23',
  ...figures(certifiedBp),
  weightSetVersion: 1,
  baselineVersion: null,
  packages: [
    { wbsNodeId: id('0c001'), code: '03', name: 'Concrete', nameAr: null, ...figures(certifiedBp) },
  ],
});

interface Answers {
  readonly submittals?: readonly SubmittalDetail[];
  readonly drawings?: DrawingPage;
  readonly openable?: DrawingPage;
  /** The server fails on the list of openable drawings, and on no other. */
  readonly openableFails?: boolean;
  readonly progress?: ProgressOverview;
  readonly refused?: string;
}

function server({ refused, ...answers }: Answers = {}) {
  const all = answers.submittals ?? [mine, theirs, approved];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    const { operationId } = route;
    if (operationId === refused) return Promise.reject(refusal(403, 'FORBIDDEN', operationId));
    if (operationId === listSubmittalsRoute.operationId) {
      const waiting = options.query?.['filter[waitingOn]'] === 'me';
      const states = options.query?.['filter[state]']?.split(',');
      const data = all
        .filter(
          (one) =>
            !waiting ||
            one.reviewSteps.some(
              (step) => step.status === 'open' && step.organisationId === TEST_ORGANISATION_ID,
            ),
        )
        .filter((one) => states === undefined || states.includes(one.state));
      return ok({ data, page: { limit: 200, nextCursor: null } });
    }
    if (operationId === listDrawingsRoute.operationId) {
      // The server narrows to revisions the caller was given when a container filter is asked.
      if (options.query?.['filter[container]'] === undefined) {
        return ok(answers.drawings ?? drawings(null));
      }
      if (answers.openableFails) {
        return Promise.reject(refusal(500, 'INTERNAL_ERROR', operationId));
      }
      return ok(answers.openable ?? drawings(null));
    }
    if (operationId === getProgressOverviewRoute.operationId) {
      return ok(answers.progress ?? progress(3500));
    }
    if (operationId === getStageRoute.operationId) {
      return ok({
        stage: 'construction',
        earlyWorks: false,
        mayOpen: false,
        mayMarkEarlyWorks: false,
        submissionsOpen: true,
      });
    }
    if (operationId === listMeetingsRoute.operationId) {
      return ok({
        items: [meeting('2026-12-09', '0b001'), meeting('2026-12-16', '0b002')],
        nextCursor: null,
      });
    }
    if (operationId === getProjectContractDatesRoute.operationId) {
      return ok({
        contractId: id('0e001'),
        lastSeq: 1,
        initialCompletionDate: '2028-06-30',
        currentCompletionDate: '2028-06-30',
        adjustments: [],
      });
    }
    return Promise.reject(new Error(`Unexpected call: ${operationId}`));
  });
  return { client: { call } as unknown as ApiClient, call };
}

const figure = (name: RegExp) => screen.findByRole('link', { name });

describe('project overview', () => {
  it('counts_what_waits_for_the_company_and_opens_the_record', async () => {
    await renderApp({ path, permissions: ALL, apiClient: server().client });

    expect(await figure(/Waiting for your company\s*1/)).toHaveAttribute(
      'href',
      `${path}/document-control/submittals`,
    );
    const waiting = screen.getByRole('region', { name: 'Waiting for your company' });
    expect(within(waiting).getByRole('link', { name: 'Porcelain floor tile' })).toHaveAttribute(
      'href',
      `${path}/document-control/submittals/${mine.id}`,
    );
  });

  it('lists_the_late_ones_of_other_companies_apart', async () => {
    await renderApp({ path, permissions: ALL, apiClient: server().client });

    const late = await screen.findByRole('region', { name: 'Late with other companies' });
    expect(within(late).getByRole('link', { name: 'Toilet block layout' })).toBeInTheDocument();
    expect(within(late).queryByRole('link', { name: 'Porcelain floor tile' })).toBeNull();
    expect(late).toHaveTextContent('Gulf Design');
  });

  it('opens_the_register_filtered_by_the_state_that_was_counted', async () => {
    const api = server();
    const { router } = await renderApp({
      path,
      permissions: ALL,
      projects: seat('developer'),
      apiClient: api.client,
    });

    const states = await screen.findByRole('region', { name: 'Submittals by state' });
    const link = within(states).getByRole('link', { name: /Approved\s*1/ });
    await userEvent.click(link);

    // The register is its own lazy chunk: on a loaded machine it takes more than a second.
    expect(
      await screen.findByRole('link', { name: 'MT-MAS-AR-009' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'MT-SHD-AR-021' })).toBeNull();
    expect(router.state.location.search).toEqual({ view: 'all', state: 'approved' });
    expect(api.call).toHaveBeenCalledWith(
      listSubmittalsRoute,
      expect.objectContaining({
        query: expect.objectContaining({ 'filter[state]': 'approved' }) as unknown,
      }),
    );
    await userEvent.click(screen.getByRole('link', { name: /Show every state/ }));
    expect(await screen.findByRole('link', { name: 'MT-SHD-AR-021' })).toBeInTheDocument();
  });

  it('gives_the_contractor_the_late_ones_beside_the_drawings_in_place_of_the_states', async () => {
    await renderApp({
      path,
      permissions: ALL,
      projects: seat('main_contractor'),
      apiClient: server().client,
    });

    expect(await screen.findByRole('region', { name: 'Late with other companies' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Submittals by state' })).toBeNull();
  });

  it('shows_the_newest_drawings_and_certified_progress', async () => {
    await renderApp({ path, permissions: ALL, apiClient: server().client });

    const latest = await screen.findByRole('region', { name: 'Latest drawings' });
    expect(within(latest).getByRole('link', { name: /Level 5 toilet core/ })).toHaveAttribute(
      'href',
      `${path}/document-control/drawings/${id('0d001')}`,
    );
    expect(await figure(/Certified progress\s*35%/)).toBeInTheDocument();
    expect(await figure(/Drawings\s*1/)).toBeInTheDocument();
  });

  it('lists_only_drawings_the_reader_may_open_while_the_count_stays_the_registers', async () => {
    const api = server({ openable: { data: [], page: { limit: 4, nextCursor: null } } });
    await renderApp({ path, permissions: ALL, apiClient: api.client });

    const latest = await screen.findByRole('region', { name: 'Latest drawings' });
    expect(latest).toHaveTextContent('No drawing is shared with your company yet.');
    expect(within(latest).queryByRole('link', { name: /Level 5/ })).toBeNull();
    expect(await figure(/Drawings\s*1/)).toBeInTheDocument();
    expect(
      api.call.mock.calls.map(([, options]) => options?.query?.['filter[container]']),
    ).toContain('wip,shared,published');
  });

  it('says_when_the_drawings_the_reader_may_open_could_not_be_loaded', async () => {
    await renderApp({ path, permissions: ALL, apiClient: server({ openableFails: true }).client });

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Latest drawings' })).toBeNull();
    expect(await figure(/Drawings\s*1/)).toBeInTheDocument();
  });

  it('leaves_out_a_count_it_could_only_know_in_part', async () => {
    await renderApp({
      path,
      permissions: ALL,
      apiClient: server({ drawings: drawings('more') }).client,
    });

    await screen.findByRole('region', { name: 'Latest drawings' });
    expect(screen.queryByRole('link', { name: /^Drawings\s*1/ })).toBeNull();
  });

  it('never_shows_a_missing_figure_as_zero', async () => {
    await renderApp({
      path,
      permissions: ALL,
      apiClient: server({ progress: progress(null) }).client,
    });

    await screen.findByRole('region', { name: 'Progress' });
    expect(screen.queryByRole('link', { name: /Certified progress/ })).toBeNull();
    expect(screen.getByRole('main')).not.toHaveTextContent('0%\u200f');
    expect(screen.getByRole('region', { name: 'Progress' })).toHaveTextContent('42%');
  });

  it('asks_for_nothing_the_person_may_not_see', async () => {
    const api = server();
    await renderApp({ path, permissions: ['drawing:view'], apiClient: api.client });

    await screen.findByRole('region', { name: 'Latest drawings' });
    expect(screen.queryByRole('region', { name: 'Waiting for your company' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Progress' })).toBeNull();
    expect(api.call.mock.calls.map(([route]) => route.operationId)).toEqual([
      listDrawingsRoute.operationId,
      listDrawingsRoute.operationId,
    ]);
  });

  it('leaves_out_a_part_the_server_refuses', async () => {
    await renderApp({
      path,
      permissions: ALL,
      apiClient: server({ refused: getProgressOverviewRoute.operationId }).client,
    });

    await screen.findByRole('region', { name: 'Latest drawings' });
    expect(screen.queryByRole('region', { name: 'Progress' })).toBeNull();
  });

  it('says_the_stage_and_the_completion_date_under_the_name', async () => {
    await renderApp({ path, permissions: ALL, apiClient: server().client });

    const facts = await screen.findByRole('list', { name: 'About the project' });
    await within(facts).findByText('Stage: Construction');
    expect(await within(facts).findByText('Contract completion: 30 Jun 2028')).toBeInTheDocument();
  });

  it('leaves_out_a_fact_it_is_refused', async () => {
    await renderApp({
      path,
      permissions: ALL,
      apiClient: server({ refused: getProjectContractDatesRoute.operationId }).client,
    });

    await screen.findByText('Stage: Construction');
    expect(screen.queryByText(/Contract completion/)).toBeNull();
  });

  it('gives_each_work_package_one_row_of_figures_with_the_missing_ones_said', async () => {
    await renderApp({ path, permissions: ALL, apiClient: server().client });

    const panel = await screen.findByRole('region', { name: 'Progress' });
    const row = within(panel).getByRole('row', { name: /Concrete/ });
    expect(row).toHaveTextContent('35%');
    expect(row).toHaveTextContent('42%');
    // Nobody has a plan here, so there is no column of planned figures.
    expect(within(panel).queryByRole('columnheader', { name: 'Planned' })).toBeNull();
    expect(panel.querySelector('[data-bar]')).not.toBeNull();

    await userEvent.click(within(panel).getByRole('button', { name: 'Show as a table' }));
    expect(panel.querySelector('[data-bar]')).toBeNull();
    expect(within(panel).getByRole('button', { name: 'Hide the table' })).toBeInTheDocument();
  });

  it('speaks_arabic_in_the_polite_plural', async () => {
    await renderApp({ path, language: 'ar', permissions: ALL, apiClient: server().client });

    expect(await screen.findByRole('region', { name: 'بانتظار شركتكم' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'أحدث المخططات' })).toHaveTextContent(
      'دورات مياه الطابق الخامس',
    );
  });

  it('names_a_package_in_arabic_where_it_has_an_arabic_name_and_as_written_elsewhere', async () => {
    const overview = progress(3500);
    const packages = overview.packages.flatMap((concrete) => [
      { ...concrete, nameAr: 'الهيكل الخرساني' },
      { ...concrete, wbsNodeId: id('0c002'), name: 'Blockwork' },
    ]);
    await renderApp({
      path,
      language: 'ar',
      permissions: ALL,
      apiClient: server({ progress: { ...overview, packages } }).client,
    });

    const panel = await screen.findByRole('region', { name: 'الإنجاز' });
    expect(within(panel).getByText('الهيكل الخرساني')).toHaveAttribute('lang', 'ar');
    expect(within(panel).getByText('Blockwork')).toHaveAttribute('lang', 'en');
    expect(within(panel).queryByText('Concrete')).toBeNull();
  });

  it('gives_the_developer_its_decisions_the_handover_and_who_is_late', async () => {
    await renderApp({
      path,
      permissions: ALL,
      projects: seat('developer'),
      apiClient: server().client,
    });

    await figure(/Days to contract completion/);
    // The figures the project is judged by stand first and large, the index after them.
    expect(await tiles()).toEqual([
      'Certified progress',
      'Late with others',
      'Days to contract completion',
      'Submittals for your decision',
      'Submittals in review',
    ]);
    expect(
      screen.getByRole('region', { name: 'Submittals for your decision' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Delays: who has to act' })).toHaveTextContent(
      'Gulf Design',
    );
    expect(await screen.findByText(/Last meeting: 16 Dec 2026/)).toBeInTheDocument();
    // No amount of money anywhere on the page (L-062).
    expect(screen.getByRole('main')).not.toHaveTextContent(/AED|درهم/);
  });

  it('says_that_no_submittal_waits_and_not_that_nothing_does', async () => {
    const { client } = server({ submittals: [approved] });
    await renderApp({ path, permissions: ALL, projects: seat('developer'), apiClient: client });

    // Other parts of the page may well have something for the reader: only submittals were counted.
    // The head of the page and its list say it alike.
    await waitFor(() => {
      expect(screen.getAllByText('No submittal waits for you')).toHaveLength(2);
    });
    expect(screen.queryByText(/Nothing (is waiting|waits) for you/)).not.toBeInTheDocument();
  });

  it('gives_the_consultant_what_waits_for_its_review', async () => {
    await renderApp({
      path,
      permissions: ALL,
      projects: seat('lead_consultant'),
      apiClient: server().client,
    });

    await figure(/Certified progress|Drawings/);
    expect(await tiles()).toContain('Waiting for your review');
    expect(screen.getByRole('link', { name: 'See what waits' })).toHaveAttribute(
      'href',
      `${path}/document-control/submittals`,
    );
    expect(screen.getByRole('img', { name: 'Stage: Construction' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Waiting for your review' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Days to contract completion/ })).toBeNull();
  });

  it('never_cuts_the_name_of_a_figure_and_keeps_the_numbers_of_a_row_in_line', async () => {
    await renderApp({
      path,
      permissions: ALL,
      projects: seat('lead_consultant'),
      apiClient: server().client,
    });

    const tile = await figure(/Waiting for your review/);
    const name = within(tile).getByText('Waiting for your review');
    expect(name).not.toHaveClass('truncate');
    // A name on two lines moves every number of its row down with it.
    expect(tile).toHaveClass('grid-rows-subgrid', 'row-span-3');
    expect(tile.closest('li')).toHaveClass('grid-rows-subgrid', 'row-span-3');
  });

  it('gives_the_contractor_what_came_back_first', async () => {
    const returned = submittal({
      id: id('0f004'),
      ref: 'MT-SHD-ME-012',
      state: 'returned',
      titleEn: 'Pump room layout',
      ownerOrganisationId: TEST_ORGANISATION_ID,
      reviewSteps: [],
    });
    await renderApp({
      path,
      permissions: ALL,
      apiClient: server({ submittals: [mine, theirs, returned] }).client,
    });

    await figure(/Came back to you\s*1/);
    expect(await tiles()).toContain('Came back to you');
    expect(
      screen.getByRole('heading', { name: '1 submittal came back to you' }),
    ).toBeInTheDocument();
    const back = screen.getByRole('region', { name: 'Came back to you' });
    expect(within(back).getByRole('link', { name: 'Pump room layout' })).toBeInTheDocument();
    // What came back is the only thing the head speaks of, and its button leads to it.
    const head = screen.getByRole('heading', { name: '1 submittal came back to you' });
    expect(head.parentElement).not.toHaveTextContent(/is late|Nothing is late/);
    const href = screen.getByRole('link', { name: /See what waits/ }).getAttribute('href') ?? '';
    const search = new URL(href, 'http://localhost').searchParams;
    expect([search.get('view'), search.get('state')]).toEqual(['all', 'returned,rejected']);
  });

  it('says_how_many_days_are_left', async () => {
    const soon = submittal({
      id: id('0f005'),
      titleEn: 'Lift shaft detail',
      reviewSteps: [
        reviewStep({
          organisationId: TEST_ORGANISATION_ID,
          dueAt: new Date(Date.now() + 3.5 * 86_400_000).toISOString(),
        }),
      ],
    });
    const call = server({ submittals: [soon] });
    await renderApp({ path, permissions: ALL, apiClient: call.client });

    expect(await screen.findByText(/4 days left/)).toBeInTheDocument();
  });
});
