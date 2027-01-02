/** What a widget does when it reads itself again: as whom, and what stays on the screen. */
import { getWidgetDataRoute } from '@pm/contracts';
import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { dashboardClient, fakeDashboard, testWidget, testWorkRow } from '../../test/fake-dashboard';
import { renderApp } from '../../test/render-app';

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-22T10:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function open(items = [testWorkRow(1)]) {
  const fake = fakeDashboard([testWidget('W01', 'My Work')], {
    W01: { items, hasMore: false },
  });
  const client = dashboardClient(fake);
  const call = vi.fn((...args: Parameters<ApiClient['call']>) => client.call(...args));
  await renderApp({
    path: `/projects/${TEST_PROJECT.projectId}/dashboard`,
    permissions: ['dashboard:view'],
    apiClient: { ...client, call: call as ApiClient['call'] },
  });
  const mine = within(await screen.findByRole('region', { name: 'My Work' }));
  const reads = () =>
    call.mock.calls
      .filter(([route]) => route.operationId === getWidgetDataRoute.operationId)
      .map(([, options]) => options);
  return { fake, mine, reads };
}

/** Long enough for the interval and the retries of a failure that may pass. */
const REFRESHED = 3 * 60_000;

describe('a widget that reads itself again', () => {
  it('asks in the background, which keeps no session alive', async () => {
    const { mine, reads } = await open();
    await mine.findByRole('link', { name: /Stone sample 1/ });

    await pass(REFRESHED);

    const [first, ...rest] = reads();
    expect(first).toMatchObject({ isBackground: false });
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.every((options) => options?.isBackground === true)).toBe(true);
  });

  it('keeps the rows and says they may be old when the refresh fails', async () => {
    const { fake, mine } = await open();
    await mine.findByRole('link', { name: /Stone sample 1/ });

    fake.failures['W01'] = refusal(503, 'UNAVAILABLE', 'getWidgetData');
    await pass(REFRESHED);

    expect(mine.getByText('This may be out of date')).toBeVisible();
    expect(mine.getByRole('link', { name: /Stone sample 1/ })).toBeVisible();
    expect(mine.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  it('does not go on saying that nothing waits when the refresh fails', async () => {
    const { fake, mine } = await open([]);
    await mine.findByText('Nothing waits for you');

    fake.failures['W01'] = refusal(503, 'UNAVAILABLE', 'getWidgetData');
    await pass(REFRESHED);

    expect(mine.getByText('This may be out of date')).toBeVisible();
    expect(mine.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  it('drops the old rows when the refresh is refused', async () => {
    const { fake, mine } = await open();
    await mine.findByRole('link', { name: /Stone sample 1/ });

    fake.failures['W01'] = refusal(403, 'FORBIDDEN', 'getWidgetData');
    await pass(REFRESHED);

    expect(mine.queryByRole('link', { name: /Stone sample 1/ })).toBeNull();
    expect(mine.getByText('This part could not be loaded')).toBeVisible();
  });
});
