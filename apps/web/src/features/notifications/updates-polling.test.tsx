/**
 * What the page asks for by itself, and as whom. A call the person did not make must never keep
 * their session alive, and a server that is down must not be asked at full pace.
 */
import { listNotificationsRoute, unreadCountRoute } from '@pm/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refusal } from '../../test/fake-api';
import { fakeUpdates, testUpdate } from '../../test/fake-updates';
import { renderApp } from '../../test/render-app';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-22T10:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const list = () => screen.findByRole('list', { name: 'Updates' });
const rows = async () => within(await list()).getAllByRole('listitem');

type App = Awaited<ReturnType<typeof renderApp>>;
const asked = (app: App, route: { readonly operationId: string }) =>
  app.api.call.mock.calls
    .filter(([called]) => called.operationId === route.operationId)
    .map(([, options]) => options);
const failure = (route: { readonly operationId: string }, status: number, code: string) =>
  refusal(status, code, route.operationId);

describe('what the page asks by itself', () => {
  it('asks_for_the_list_again_as_a_background_call', async () => {
    const app = await renderApp({ path: '/my-work', updates: fakeUpdates([testUpdate(1)]) });
    await rows();
    expect(asked(app, listNotificationsRoute)[0]).toMatchObject({ isBackground: false });

    await pass(MINUTE);

    expect(asked(app, listNotificationsRoute).length).toBeGreaterThan(1);
    expect(asked(app, listNotificationsRoute).at(-1)).toMatchObject({ isBackground: true });
  });

  it('stays_a_background_call_when_the_list_never_succeeded', async () => {
    const updates = fakeUpdates([testUpdate(1)]);
    updates.failures[listNotificationsRoute.operationId] = failure(
      listNotificationsRoute,
      500,
      'INTERNAL_ERROR',
    );
    const app = await renderApp({ path: '/my-work', updates });
    await screen.findByRole('alert');

    await pass(10 * MINUTE);

    const [first, ...rest] = asked(app, listNotificationsRoute);
    expect(first).toMatchObject({ isBackground: false });
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.every((options) => options?.isBackground === true)).toBe(true);
  });

  it('counts_again_every_half_minute_and_reads_the_list_when_something_arrived', async () => {
    const updates = fakeUpdates([testUpdate(1)]);
    const app = await renderApp({ path: '/my-work', updates });
    await rows();
    const before = asked(app, unreadCountRoute).length;

    updates.items = [testUpdate(2), ...updates.items];
    // Before the list's own minute is over: only the arrival can have asked for it.
    await pass(31 * SECOND);

    expect(asked(app, unreadCountRoute).length).toBeGreaterThan(before);
    await waitFor(async () => {
      expect(await rows()).toHaveLength(2);
    });
  });

  it('stops_asking_after_a_refusal', async () => {
    const updates = fakeUpdates([testUpdate(1)]);
    for (const route of [listNotificationsRoute, unreadCountRoute]) {
      updates.failures[route.operationId] = failure(route, 403, 'FORBIDDEN');
    }
    const app = await renderApp({ path: '/my-work', updates });
    await screen.findByRole('heading', { name: 'You cannot see updates' });
    const counts = asked(app, unreadCountRoute).length;
    const lists = asked(app, listNotificationsRoute).length;

    await pass(10 * MINUTE);

    expect(asked(app, unreadCountRoute)).toHaveLength(counts);
    expect(asked(app, listNotificationsRoute)).toHaveLength(lists);
  });

  it('asks_less_and_less_while_the_server_is_down_and_as_before_once_it_answers', async () => {
    const updates = fakeUpdates([testUpdate(1)]);
    updates.failures[unreadCountRoute.operationId] = failure(
      unreadCountRoute,
      503,
      'SERVICE_UNAVAILABLE',
    );
    const app = await renderApp({ path: '/my-work', updates });
    await rows();

    await pass(10 * MINUTE);
    // Every half minute it would be 21.
    const whileDown = asked(app, unreadCountRoute).length;
    expect(whileDown).toBeGreaterThan(2);
    expect(whileDown).toBeLessThan(7);

    updates.failures = {};
    await pass(5 * MINUTE);
    const answered = asked(app, unreadCountRoute).length;
    await pass(MINUTE);
    expect(asked(app, unreadCountRoute).length - answered).toBeGreaterThanOrEqual(2);
  });

  it('asks_as_the_person_when_they_ask_for_older_updates', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const updates = fakeUpdates([testUpdate(3), testUpdate(2), testUpdate(1)]);
    updates.pageSize = 2;
    const app = await renderApp({ path: '/my-work', updates });
    await rows();

    await user.click(screen.getByRole('button', { name: 'Show older updates' }));
    await waitFor(async () => {
      expect(await rows()).toHaveLength(3);
    });

    expect(asked(app, listNotificationsRoute).at(-1)).toMatchObject({
      isBackground: false,
      query: { cursor: '2' },
    });
  });
});

describe('a page left open', () => {
  it('says_every_new_arrival_also_when_the_words_are_the_same', async () => {
    const updates = fakeUpdates([testUpdate(1)]);
    await renderApp({ path: '/my-work', updates });
    await rows();

    updates.items = [testUpdate(2), ...updates.items];
    await pass(31 * SECOND);
    const first = await screen.findByText('1 new update');
    updates.items = [testUpdate(3), ...updates.items];
    await pass(31 * SECOND);

    // A screen reader speaks what is added, so the same words have to be a new addition.
    await waitFor(() => {
      expect(screen.getByText('1 new update')).not.toBe(first);
    });
    expect(screen.getByText('1 new update').closest('[aria-live]')).toHaveAttribute(
      'aria-live',
      'polite',
    );
  });

  it('keeps_the_age_of_an_update_true', async () => {
    const updates = fakeUpdates([testUpdate(1, { createdAt: '2026-12-22T10:00:00.000Z' })]);
    await renderApp({ path: '/my-work', updates });
    const [row] = await rows();
    expect(row).toHaveTextContent('Now');

    // No answer redraws the page from here on: only the clock can.
    updates.isListSilent = true;
    updates.isCountSilent = true;
    await pass(3 * MINUTE);

    expect(row).toHaveTextContent('3 minutes ago');
  });
});

describe('the words and the look', () => {
  it('names_the_due_date_in_arabic_without_saying_that_it_is_due', async () => {
    await renderApp({
      path: '/my-work',
      language: 'ar',
      updates: fakeUpdates([testUpdate(1, { record: { dueDate: '2026-12-29' } })]),
    });

    const list = await screen.findByRole('list', { name: 'المستجدات' });
    expect(list).toHaveTextContent('تاريخ الاستحقاق');
  });

  it('draws_the_read_marks_as_quiet_buttons_in_ink_with_an_underline', async () => {
    await renderApp({ path: '/my-work', updates: fakeUpdates([testUpdate(1)]) });
    await rows();

    for (const name of ['Mark as read', 'Mark all as read']) {
      const classes = (await screen.findByRole('button', { name })).className.split(' ');
      expect(classes, name).toContain('text-text');
      expect(classes, name).toContain('underline');
      expect(classes, name).not.toContain('text-accent-text');
    }
  });
});
