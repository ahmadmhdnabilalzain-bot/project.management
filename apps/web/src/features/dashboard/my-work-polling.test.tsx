/** The same rules as for the updates: what the page asks by itself keeps no session alive. */
import { countWorkItemsRoute, listWorkItemsRoute } from '@pm/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refusal } from '../../test/fake-api';
import { fakeWork, testWorkItem } from '../../test/fake-work';
import { renderApp } from '../../test/render-app';

const MINUTE = 60_000;

beforeEach(() => {
  // 22 December 2026, 23:58 in Dubai.
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-22T19:58:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
type App = Awaited<ReturnType<typeof renderApp>>;
const asked = (app: App, route: { readonly operationId: string }) =>
  app.api.call.mock.calls
    .filter(([called]) => called.operationId === route.operationId)
    .map(([, options]) => options);

describe('what the work list asks by itself', () => {
  it('stays_a_background_call_and_slows_down_when_it_never_succeeded', async () => {
    const work = fakeWork([testWorkItem(1)]);
    for (const route of [listWorkItemsRoute, countWorkItemsRoute]) {
      work.failures[route.operationId] = refusal(500, 'INTERNAL_ERROR', route.operationId);
    }
    const app = await renderApp({ path: '/my-work', work });
    await screen.findByRole('alert');

    await pass(10 * MINUTE);

    for (const route of [listWorkItemsRoute, countWorkItemsRoute]) {
      const [first, ...rest] = asked(app, route);
      expect(first).toMatchObject({ isBackground: false });
      expect(rest.length).toBeGreaterThan(0);
      // Every minute it would be ten more.
      expect(rest.length).toBeLessThan(5);
      expect(rest.every((options) => options?.isBackground === true)).toBe(true);
    }
  });

  it('asks_as_the_person_when_they_ask_for_more', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const work = fakeWork([testWorkItem(1), testWorkItem(2)]);
    work.pageSize = 1;
    const app = await renderApp({ path: '/my-work', work });

    await user.click(await screen.findByRole('button', { name: 'Show more work' }));
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Review: Stone sample 2' })).toBeInTheDocument();
    });

    expect(asked(app, listWorkItemsRoute).at(-1)).toMatchObject({
      isBackground: false,
      query: { cursor: '1' },
    });
  });

  it('moves_an_item_to_today_when_the_day_on_site_turns', async () => {
    const work = fakeWork([testWorkItem(1, { dueAt: '2026-12-23T06:00:00.000000Z' })]);
    await renderApp({ path: '/my-work', work });
    expect(await screen.findByRole('region', { name: 'Coming up' })).toBeInTheDocument();

    // No answer redraws the page from here on: only the clock can.
    work.isListSilent = true;
    work.isCountSilent = true;
    await pass(3 * MINUTE);

    const today = screen.getByRole('region', { name: 'Today' });
    expect(within(today).getByRole('listitem')).toHaveTextContent('Stone sample 1');
  });
});
