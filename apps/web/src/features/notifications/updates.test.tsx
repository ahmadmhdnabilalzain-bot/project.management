import {
  listNotificationsRoute,
  markAllReadRoute,
  markReadRoute,
  unreadCountRoute,
} from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_ORGANISATION_ID, TEST_PROJECT } from '../../test/fake-api';
import { fakeUpdates, testUpdate } from '../../test/fake-updates';
import { renderApp } from '../../test/render-app';

const bell = () => screen.getByRole('link', { name: /^Updates/ });
const list = () => screen.findByRole('list', { name: 'Updates' });
const rows = async () => within(await list()).getAllByRole('listitem');
async function firstRow(): Promise<HTMLElement> {
  const [row] = await rows();
  if (row === undefined) throw new Error('The list has no row.');
  return row;
}
const callsTo = (
  app: Awaited<ReturnType<typeof renderApp>>,
  route: { readonly operationId: string },
) => app.api.call.mock.calls.filter(([called]) => called.operationId === route.operationId);

const blockerUpdate = () =>
  testUpdate(1, {
    typeKey: 'platform.blocker_raised',
    title: 'A blocker is waiting for your company',
    record: {
      type: 'blocker',
      typeLabel: 'Blocker',
      reference: 'MT1-BLK-0001',
      title: 'No power on level 6',
      deepLink: `/projects/${TEST_PROJECT.projectId}/blockers/0190c7a1-0000-7000-8000-0000000000b1`,
    },
  });

describe('the bell', () => {
  it('says_how_many_updates_are_unread', async () => {
    await renderApp({
      path: '/my-work',
      updates: fakeUpdates([testUpdate(3), testUpdate(2), testUpdate(1)]),
    });

    await waitFor(() => {
      expect(bell()).toHaveAccessibleName('Updates, 3 unread');
    });
    expect(bell()).toHaveTextContent('3');
  });

  it('shows_no_number_when_nothing_is_unread', async () => {
    const app = await renderApp({
      path: '/my-work',
      updates: fakeUpdates([testUpdate(1, { readAt: '2026-12-22T08:30:00.000Z' })]),
    });

    await waitFor(() => {
      expect(callsTo(app, unreadCountRoute)).not.toHaveLength(0);
    });
    expect(bell()).toHaveAccessibleName('Updates');
    expect(bell()).toHaveTextContent('');
  });

  it('shows_a_capped_count_as_99_plus', async () => {
    const updates = fakeUpdates();
    updates.count = { count: 99, capped: true };
    await renderApp({ path: '/my-work', updates });

    await waitFor(() => {
      expect(bell()).toHaveTextContent('99+');
    });
    expect(bell()).toHaveAccessibleName('Updates, more than 99 unread');
  });

  it('asks_for_the_count_without_keeping_the_session_alive', async () => {
    const app = await renderApp({ path: '/my-work', updates: fakeUpdates([testUpdate(1)]) });

    await waitFor(() => {
      expect(callsTo(app, unreadCountRoute)).not.toHaveLength(0);
    });
    expect(callsTo(app, unreadCountRoute)[0]?.[1]).toMatchObject({ isBackground: true });
  });

  it('announces_a_new_update_politely_and_leaves_the_focus_where_it_is', async () => {
    const updates = fakeUpdates([testUpdate(1)]);
    const app = await renderApp({ path: '/my-work', updates });
    const link = await within(await list()).findByRole('link');
    link.focus();
    await waitFor(() => {
      expect(bell()).toHaveAccessibleName('Updates, 1 unread');
    });
    expect(screen.queryByText(/new update/)).not.toBeInTheDocument();

    updates.items = [testUpdate(2), ...updates.items];
    await app.queryClient.refetchQueries({ queryKey: ['updates'] });

    const announced = await screen.findByText('1 new update');
    expect(announced.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');
    await waitFor(async () => {
      expect(await rows()).toHaveLength(2);
    });
    expect(link).toHaveFocus();
  });

  it('takes_the_reader_to_the_updates_and_puts_the_focus_on_their_heading', async () => {
    const user = userEvent.setup();
    const app = await renderApp({ path: '/status', updates: fakeUpdates([testUpdate(1)]) });

    await user.click(bell());

    const heading = await screen.findByRole('heading', { level: 2, name: 'Updates' });
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });
    expect(app.router.state.location.pathname).toBe('/my-work');
  });
});

describe('the updates of My Work', () => {
  it('names_each_record_and_links_to_the_screen_that_opens_it', async () => {
    await renderApp({ path: '/my-work', updates: fakeUpdates([testUpdate(2)]) });

    const row = await firstRow();
    const link = within(row).getByRole('link', { name: 'A step is waiting for you' });
    expect(link).toHaveAttribute(
      'href',
      expect.stringContaining(`/projects/${TEST_PROJECT.projectId}/document-control/submittals/`),
    );
    expect(row).toHaveTextContent('Submittal');
    expect(row).toHaveTextContent('MT1-MAS-0002');
    expect(row).toHaveTextContent('Lobby floor stone');
    expect(row).toHaveTextContent(TEST_PROJECT.name);
    expect(within(row).getByText('Unread')).toBeInTheDocument();
    // A state code is the server's word, not the reader's.
    expect(row).not.toHaveTextContent('in_review');
  });

  it('says_what_a_record_without_a_screen_is_and_offers_no_dead_link', async () => {
    const update = blockerUpdate();
    // No screen opens a permit yet.
    const deepLink = `/projects/${TEST_PROJECT.projectId}/permit-register/0190c7a1-0000-7000-8000-0000000000b1`;
    await renderApp({
      path: '/my-work',
      updates: fakeUpdates([{ ...update, record: { ...update.record, deepLink } }]),
    });

    const row = await firstRow();
    expect(within(row).queryByRole('link')).not.toBeInTheDocument();
    expect(row).toHaveTextContent('A blocker is waiting for your company');
    expect(row).toHaveTextContent('MT1-BLK-0001');
    expect(row).toHaveTextContent('No power on level 6');
  });

  it('leaves_no_empty_place_for_the_project_of_a_record_that_has_none', async () => {
    const update = blockerUpdate();
    const record = { ...update.record, projectName: '' };
    await renderApp({ path: '/my-work', updates: fakeUpdates([{ ...update, record }]) });

    const row = await screen.findByText('A blocker is waiting for your company');
    expect(row.closest('li')?.textContent).not.toMatch(/·\s*·|No power on level 6\s*·/);
  });

  it('opens_a_blocker_from_its_notice', async () => {
    await renderApp({ path: '/my-work', updates: fakeUpdates([blockerUpdate()]) });

    const link = within(await firstRow()).getByRole('link');
    expect(link).toHaveAttribute('href', blockerUpdate().record.deepLink);
  });

  it('shows_when_where_why_and_by_when_if_the_record_says', async () => {
    await renderApp({
      path: '/my-work',
      updates: fakeUpdates([
        testUpdate(1, {
          record: {
            when: '23 Dec 2026, 10:00 (GST)',
            place: 'Site office',
            note: 'The consultant is away',
            dueDate: '2026-12-29',
          },
        }),
      ]),
    });

    const row = await firstRow();
    expect(row).toHaveTextContent('23 Dec 2026, 10:00 (GST)');
    expect(row).toHaveTextContent('Site office');
    expect(row).toHaveTextContent('The consultant is away');
    expect(row).toHaveTextContent('Due 29 Dec 2026');
  });

  it('marks_an_update_read_when_its_record_is_opened', async () => {
    const user = userEvent.setup();
    const update = testUpdate(1);
    const app = await renderApp({ path: '/my-work', updates: fakeUpdates([update]) });

    await user.click(within(await list()).getByRole('link'));

    await waitFor(() => {
      expect(callsTo(app, markReadRoute)[0]?.[1]).toMatchObject({
        params: { notificationId: update.id },
      });
    });
    await waitFor(() => {
      expect(bell()).toHaveAccessibleName('Updates');
    });
  });

  it('marks_one_update_read_on_request_and_keeps_the_focus_on_its_row', async () => {
    const user = userEvent.setup();
    await renderApp({ path: '/my-work', updates: fakeUpdates([blockerUpdate()]) });

    const row = await firstRow();
    await user.click(within(row).getByRole('button', { name: 'Mark as read' }));

    await waitFor(() => {
      expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    });
    expect(within(row).getByText('A blocker is waiting for your company')).toHaveFocus();
    expect(within(row).queryByText('Unread')).not.toBeInTheDocument();
  });

  it('marks_all_shown_as_read_for_the_company_on_screen', async () => {
    const user = userEvent.setup();
    const app = await renderApp({
      path: '/my-work',
      updates: fakeUpdates([testUpdate(7), testUpdate(4)]),
    });
    await list();

    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));

    await waitFor(() => {
      expect(callsTo(app, markAllReadRoute)[0]?.[1]).toMatchObject({
        body: { upToSeq: 7, organisationId: TEST_ORGANISATION_ID },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('heading', { level: 2, name: 'Updates' })).toHaveFocus();
  });

  it('says_that_the_person_now_acts_for_another_company', async () => {
    const user = userEvent.setup();
    const updates = fakeUpdates([testUpdate(1)]);
    updates.failures[markAllReadRoute.operationId] = refusal(
      409,
      'CONFLICT',
      markAllReadRoute.operationId,
    );
    await renderApp({ path: '/my-work', updates });
    await list();

    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You now act for another company. Reload the page and try again.',
    );
  });

  it('reads_older_updates_when_asked', async () => {
    const user = userEvent.setup();
    const updates = fakeUpdates([testUpdate(3), testUpdate(2), testUpdate(1)]);
    updates.pageSize = 2;
    await renderApp({ path: '/my-work', updates });
    expect(await rows()).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Show older updates' }));

    await waitFor(async () => {
      expect(await rows()).toHaveLength(3);
    });
    expect(screen.queryByRole('button', { name: 'Show older updates' })).not.toBeInTheDocument();
  });

  it('keeps_the_focus_when_there_is_nothing_older', async () => {
    const user = userEvent.setup();
    const updates = fakeUpdates([testUpdate(3), testUpdate(2), testUpdate(1)]);
    updates.pageSize = 2;
    await renderApp({ path: '/my-work', updates });
    await rows();

    await user.click(screen.getByRole('button', { name: 'Show older updates' }));

    await waitFor(async () => {
      expect(await rows()).toHaveLength(3);
    });
    const [, , third] = await rows();
    if (third === undefined) throw new Error('No third row.');
    expect(within(third).getByRole('link')).toHaveFocus();
  });

  it('reads_on_past_a_page_whose_records_are_all_hidden', async () => {
    const updates = fakeUpdates([testUpdate(1)]);
    updates.pageSize = 2;
    updates.hiddenFirst = 4;
    await renderApp({ path: '/my-work', updates });

    expect(await rows()).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'No updates yet' })).not.toBeInTheDocument();
  });

  it('says_that_there_are_no_updates', async () => {
    await renderApp({ path: '/my-work', updates: fakeUpdates([]) });

    expect(await screen.findByRole('heading', { name: 'No updates yet' })).toBeInTheDocument();
  });

  it('shows_that_it_is_loading', async () => {
    const updates = fakeUpdates([]);
    updates.isListSilent = true;
    await renderApp({ path: '/my-work', updates });

    expect(await screen.findByText('Loading updates…')).toHaveAttribute('role', 'status');
  });

  it('offers_to_try_again_after_a_failure', async () => {
    const user = userEvent.setup();
    const updates = fakeUpdates([testUpdate(1)]);
    updates.failures[listNotificationsRoute.operationId] = refusal(
      500,
      'INTERNAL_ERROR',
      listNotificationsRoute.operationId,
    );
    await renderApp({ path: '/my-work', updates });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The updates could not be loaded');

    updates.failures = {};
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await rows()).toHaveLength(1);
  });

  it('says_so_when_the_person_may_not_read_updates', async () => {
    const updates = fakeUpdates([testUpdate(1)]);
    for (const route of [listNotificationsRoute, unreadCountRoute]) {
      updates.failures[route.operationId] = refusal(403, 'FORBIDDEN', route.operationId);
    }
    await renderApp({ path: '/my-work', updates });

    expect(
      await screen.findByRole('heading', { name: 'You cannot see updates' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(bell()).toHaveAccessibleName('Updates');
  });

  it('reads_in_arabic_with_the_arabic_plural_and_asks_the_server_in_arabic', async () => {
    const app = await renderApp({
      path: '/my-work',
      language: 'ar',
      updates: fakeUpdates([testUpdate(3), testUpdate(2), testUpdate(1)]),
    });

    const name = 'المستجدات، 3 غير مقروءة';
    await waitFor(() => {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    });
    expect(await screen.findByRole('list', { name: 'المستجدات' })).toBeInTheDocument();
    expect(callsTo(app, listNotificationsRoute)[0]?.[1]).toMatchObject({
      query: { language: 'ar' },
    });
  });

  it('has_no_serious_accessibility_violation', async () => {
    await renderApp({ path: '/my-work', updates: fakeUpdates([testUpdate(2), blockerUpdate()]) });
    await rows();

    expect(await seriousViolations()).toEqual([]);
  });
});
