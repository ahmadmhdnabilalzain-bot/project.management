import {
  PROBLEM_CODES,
  getProgressOverviewRoute,
  getProgressSeriesRoute,
  listProgressNodesRoute,
  type ProgressFigures,
  type ProgressNodePage,
  type ProgressOverview,
  type ProgressSeries,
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

const path = `/projects/${TEST_PROJECT.projectId}/progress`;
const id = (n: number) => `0190c7a1-0000-7000-8000-0000000b${String(n).padStart(4, '0')}`;

const figures = (certifiedBp: number | null, claimedBp: number | null): ProgressFigures => ({
  certifiedBp,
  claimedBp,
  plannedBp: 6085,
  svPoints: certifiedBp === null ? null : certifiedBp - 6085,
  adherenceBp: null,
  band: 'late',
});

const named = (n: number, code: string, name: string, nameAr: string) => ({
  wbsNodeId: id(n),
  code,
  name,
  nameAr,
});

const overview = (over: Partial<ProgressOverview> = {}): ProgressOverview => ({
  asOf: '2027-01-01',
  ...figures(1000, 1250),
  weightSetVersion: 1,
  baselineVersion: 1,
  packages: [{ ...named(1, 'STR', 'Superstructure', 'الهيكل الإنشائي'), ...figures(4000, 5000) }],
  ...over,
});

const series = (scope: string): ProgressSeries => ({
  scope,
  dataDate: '2027-01-01',
  weightSetVersion: 1,
  baselineVersion: 1,
  computedAt: '2027-01-01T06:00:00.000Z',
  weeks: [
    { weekEnding: '2026-12-25', certifiedBp: 0, claimedBp: 0, plannedBp: 5900, svPoints: -5900 },
    {
      weekEnding: '2027-01-01',
      certifiedBp: 1000,
      claimedBp: 1250,
      plannedBp: 6085,
      svPoints: -5085,
    },
    {
      weekEnding: '2027-01-08',
      certifiedBp: null,
      claimedBp: null,
      plannedBp: 6300,
      svPoints: null,
    },
  ],
});

const node = (
  n: number,
  code: string,
  name: string,
  hasChildren: boolean,
): ProgressNodePage['data'][number] => ({
  ...named(n, code, name, `${name} ع`),
  hasChildren,
  weightBp: 2500,
  ...figures(4000, 5000),
  claimedEntryId: null,
  rowVersion: null,
});

interface Answers {
  readonly overview?: ProgressOverview | ApiError;
}

function server(answers: Answers = {}) {
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const query = (options.query ?? {}) as Record<string, string | undefined>;
    if (route.operationId === getProgressOverviewRoute.operationId) {
      const answer = answers.overview ?? overview();
      return answer instanceof ApiError
        ? Promise.reject(answer)
        : Promise.resolve({ status: 200, data: answer });
    }
    if (route.operationId === getProgressSeriesRoute.operationId) {
      return Promise.resolve({ status: 200, data: series(query['scope'] ?? 'project') });
    }
    if (route.operationId === listProgressNodesRoute.operationId) {
      const data = query['parentId']
        ? [node(2, 'STR.1', 'Columns', false)]
        : [node(1, 'STR', 'Superstructure', true)];
      return Promise.resolve({
        status: 200,
        data: { data, page: { limit: 50, nextCursor: null } },
      });
    }
    return Promise.reject(new Error(`Unexpected ${route.operationId}`));
  });
  const file = () => Promise.reject(new Error('This page prints nothing.'));
  return { call, client: { call: call as never, file } };
}

const open = async (answers: Answers = {}, language: 'en' | 'ar' = 'en') => {
  const api = server(answers);
  await renderApp({ path, language, permissions: ['progress:view'], apiClient: api.client });
  return api;
};

const packages = () => screen.findByRole('table', { name: 'Progress by work package' });

describe('the progress page', () => {
  it('leads with certified progress, beside claimed, planned and the difference', async () => {
    await open();

    const summary = await screen.findByRole('group', { name: 'Whole project' });
    expect(summary).toHaveTextContent(/Certified10%/);
    expect(summary).toHaveTextContent(/Claimed by contractor12.5%/);
    expect(summary).toHaveTextContent(/Planned60.9%/);
    expect(summary).toHaveTextContent(/-50.9 points/);
    expect(summary).toHaveTextContent('Late');
    expect(await seriousViolations()).toEqual([]);
  });

  it('draws the curve, with its data as a table, for the project or one package', async () => {
    const api = await open();

    await userEvent.click(await screen.findByRole('button', { name: 'Show the data table' }));
    expect(screen.getByRole('table', { name: /Progress by week/ })).toHaveTextContent('60.85%');

    await userEvent.selectOptions(screen.getByLabelText('Curve of'), 'STR');
    await vi.waitFor(() => {
      expect(
        api.call.mock.calls.some(
          ([route, options]) =>
            route.operationId === getProgressSeriesRoute.operationId &&
            (options?.query as Record<string, string> | undefined)?.['scope'] === 'STR',
        ),
      ).toBe(true);
    });
  });

  it('opens a work package and comes back', async () => {
    await open();

    await userEvent.click(
      await within(await packages()).findByRole('button', { name: /Superstructure/ }),
    );
    expect(await within(await packages()).findByText('Columns')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'All work packages' }));
    expect(
      await within(await packages()).findByRole('button', { name: /Superstructure/ }),
    ).toBeInTheDocument();
  });

  it('says that nothing can be measured without weights', async () => {
    await open({
      overview: overview({ weightSetVersion: null, certifiedBp: null, packages: [] }),
    });

    expect(await screen.findByText('No work weights yet')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says that there is no plan before a baseline is locked', async () => {
    await open({ overview: overview({ baselineVersion: null, plannedBp: null }) });

    expect(await screen.findByText(/No approved programme yet/)).toBeInTheDocument();
  });

  it('says that somebody without the right may not see it, and asks for nothing', async () => {
    const api = server({});
    await renderApp({ path, permissions: [], apiClient: api.client });

    expect(
      await screen.findByText('You may not see the progress of this project.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(api.call.mock.calls.filter(([route]) => route.operationId.includes('Progress'))).toEqual(
      [],
    );
  });

  it('shows a refusal and none of the figures', async () => {
    await open({
      overview: new ApiError({
        code: PROBLEM_CODES.forbidden,
        message: 'Forbidden',
        operation: 'getProgressOverview',
        status: 403,
      }),
    });

    expect(await screen.findByText('The progress could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('names packages in arabic', async () => {
    await open({}, 'ar');

    const table = await screen.findByRole('table', { name: 'التقدم حسب حزمة الأعمال' });
    expect(await within(table).findByText('Superstructure ع')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('the way to the import', () => {
  it('is offered only to somebody who may import', async () => {
    const api = server();
    await renderApp({ path, permissions: ['progress:view'], apiClient: api.client });
    await screen.findByRole('group', { name: 'Whole project' });
    expect(screen.queryByRole('link', { name: 'Load a baseline' })).toBeNull();
  });

  it('is there for a planner', async () => {
    const api = server();
    await renderApp({
      path,
      permissions: ['progress:view', 'schedule:import'],
      apiClient: api.client,
    });
    expect(await screen.findByRole('link', { name: 'Load a baseline' })).toHaveAttribute(
      'href',
      `${path}/import`,
    );
  });
});
