import {
  getProgressOverviewRoute,
  getWidgetDataRoute,
  PROBLEM_CODES,
  type AlertsWidget,
  type HandoverWidget,
  type RouteContract,
} from '@pm/contracts';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CallOptions } from '../../api/client';
import { ApiError } from '../../api/errors';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-ids';
import { renderApp } from '../../test/render-app';

const path = `/projects/${TEST_PROJECT.projectId}/progress`;

const countdown = (over: Partial<HandoverWidget> = {}): HandoverWidget => ({
  today: '2027-01-01',
  band: 'late',
  adherenceBp: 1643,
  handover: {
    plannedDate: '2027-10-18',
    forecastDate: '2027-11-07',
    calendarDays: 290,
    workingDays: 207,
    certifiedDate: null,
  },
  handoverHidden: false,
  ...over,
});

const noAlerts: AlertsWidget = { items: [], hasMore: false };
const late: AlertsWidget = {
  items: [
    {
      id: '0190c7a1-0000-7000-8000-0000000d0001',
      ruleKey: 'milestone.missed',
      severity: 'missed',
      subjectCode: 'M1',
      subjectName: 'Enclosure complete',
      company: 'Ironbark Contracting',
      plannedDate: '2026-12-12',
      workingDaysLate: 15,
    },
  ],
  hasMore: true,
};

const refusal = (status: 403 | 404) =>
  new ApiError({
    code: status === 403 ? PROBLEM_CODES.forbidden : PROBLEM_CODES.notFound,
    message: 'No',
    operation: 'getWidgetData',
    status,
  });

function server(tiles: {
  W36: HandoverWidget | ApiError;
  W37: AlertsWidget | ApiError;
  overview?: ApiError;
  isUnweighted?: boolean;
}) {
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    if (route.operationId === getWidgetDataRoute.operationId) {
      const { widgetId } = options.params as { widgetId: 'W36' | 'W37' };
      const data = tiles[widgetId];
      return data instanceof ApiError
        ? Promise.reject(data)
        : Promise.resolve({
            status: 200,
            data: {
              widgetId,
              widgetVersion: 2,
              status: 'ready',
              data,
              meta: { source: 'live', computedAt: '2027-01-01T06:00:00.000Z', durationMs: 3 },
            },
          });
    }
    // The rest of the page is another test's matter.
    if (route.operationId === getProgressOverviewRoute.operationId) {
      if (tiles.overview) return Promise.reject(tiles.overview);
      return Promise.resolve({
        status: 200,
        data: {
          asOf: '2027-01-01',
          certifiedBp: 1000,
          claimedBp: 1250,
          plannedBp: 6085,
          svPoints: -5085,
          adherenceBp: 1643,
          band: 'late',
          weightSetVersion: tiles.isUnweighted ? null : 1,
          baselineVersion: 1,
          packages: [],
        },
      });
    }
    return new Promise(() => undefined);
  });
  const file = () => Promise.reject(new Error('This page prints nothing.'));
  return { call, client: { call: call as never, file } };
}

const open = async (
  tiles: Parameters<typeof server>[0],
  permissions = ['progress:view', 'dashboard:view'],
  language: 'en' | 'ar' = 'en',
) => {
  const api = server(tiles);
  await renderApp({ path, language, permissions, apiClient: api.client });
  return api;
};

/** The tile, once what it holds has arrived. */
const tileWith = async (name: string, text: RegExp) => {
  await screen.findByText(text);
  return screen.getByRole('region', { name });
};

describe('the oversight tiles', () => {
  it('count the days to handover, with the forecast and the adherence', async () => {
    await open({ W36: countdown(), W37: noAlerts });

    const tile = await tileWith('Handover', /days left/);
    expect(tile).toHaveTextContent('290days left');
    expect(tile).toHaveTextContent('207 working days');
    expect(tile).toHaveTextContent(/Forecast.*7 Nov 2027/);
    expect(tile).toHaveTextContent(/16.4% of plan/);
    expect(await screen.findByText('No delay alerts.')).toBeInTheDocument();
  });

  it('say that the date is not set, never zero days', async () => {
    await open({ W36: countdown({ handover: null }), W37: noAlerts });

    const tile = await tileWith('Handover', /Date not set/);
    expect(tile).not.toHaveTextContent(/days left/);
  });

  it('say nothing of the date to somebody who may not see milestones', async () => {
    await open({ W36: countdown({ handover: null, handoverHidden: true }), W37: noAlerts });

    const tile = await tileWith('Handover', /of plan/);
    expect(tile).not.toHaveTextContent('Date not set');
    expect(tile).toHaveTextContent(/16.4% of plan/);
  });

  it('list each alert with what is late, by how much and whose it is', async () => {
    await open({ W36: countdown(), W37: late });

    const list = await tileWith('Delay alerts', /Enclosure complete/);
    expect(list).toHaveTextContent('Enclosure complete');
    expect(list).toHaveTextContent('Milestone missed');
    expect(list).toHaveTextContent('15 working days late');
    expect(list).toHaveTextContent('Ironbark Contracting');
    expect(list).toHaveTextContent('More alerts are open than are listed here.');
    expect(await seriousViolations()).toEqual([]);
  });

  it('show the countdown and the alerts before any weight is set', async () => {
    await open({ W36: countdown(), W37: late, isUnweighted: true });

    await screen.findByText('No work weights yet');
    expect(await tileWith('Handover', /days left/)).toHaveTextContent('290days left');
    expect(await tileWith('Delay alerts', /Enclosure complete/)).toHaveTextContent(
      'Milestone missed',
    );
  });

  it('call a delay that is still ahead a forecast', async () => {
    const ahead: AlertsWidget = {
      items: [
        {
          id: '0190c7a1-0000-7000-8000-0000000d0002',
          ruleKey: 'activity.float_consumed',
          severity: 'at_risk',
          subjectCode: 'A1',
          subjectName: 'Blockwork',
          company: null,
          plannedDate: '2027-03-01',
          workingDaysLate: 9,
        },
      ],
      hasMore: false,
    };
    await open({ W36: countdown(), W37: ahead });

    const list = await tileWith('Delay alerts', /Blockwork/);
    expect(list).toHaveTextContent('Forecast: 9 working days late');
  });

  it('still list the alerts to who is refused the totals', async () => {
    await open({ W36: refusal(404), W37: late, overview: refusal(404) });

    const list = await tileWith('Delay alerts', /Enclosure complete/);
    expect(list).toHaveTextContent('Milestone missed');
    expect(screen.queryByRole('region', { name: 'Handover' })).toBeNull();
  });

  it('are left out for who is refused them', async () => {
    await open({ W36: refusal(403), W37: refusal(404) });

    await screen.findByRole('group', { name: 'Whole project' });
    await vi.waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Handover' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Delay alerts' })).toBeNull();
    });
  });

  it('are not asked for without the dashboard', async () => {
    const api = await open({ W36: countdown(), W37: late }, ['progress:view']);

    await screen.findByRole('group', { name: 'Whole project' });
    expect(
      api.call.mock.calls.some(([route]) => route.operationId === getWidgetDataRoute.operationId),
    ).toBe(false);
  });

  it('read in arabic', async () => {
    await open({ W36: countdown(), W37: late }, undefined, 'ar');

    expect(await screen.findByText('معلم فائت')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'تنبيهات التأخير' })).toHaveTextContent(
      'Enclosure complete',
    );
    expect(await seriousViolations()).toEqual([]);
  });
});
