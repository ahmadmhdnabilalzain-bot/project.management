import { countWorkItemsRoute, listWorkItemsRoute } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { fakeUpdates, testUpdate } from '../../test/fake-updates';
import { fakeWork, testWorkItem } from '../../test/fake-work';
import { renderApp } from '../../test/render-app';

/** 22 December 2026, 14:00 in Dubai. Only the date is faked: the timers stay real. */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T10:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

const group = async (name: RegExp) =>
  within(await screen.findByRole('region', { name })).getAllByRole('listitem');

async function first(name: RegExp): Promise<HTMLElement> {
  const [row] = await group(name);
  if (row === undefined) throw new Error('The group has no row.');
  return row;
}

const items = () => [
  testWorkItem(1, { overdue: true, dueAt: '2026-12-18T06:00:00.000000Z' }),
  // 21:00 UTC on the 21st is already today on site, and still ahead of 14:00 there.
  testWorkItem(2, { dueAt: '2026-12-22T15:00:00.000000Z' }),
  testWorkItem(3, { dueAt: '2026-12-23T06:00:00.000000Z', kind: 'contractorCheck' }),
  testWorkItem(4, { kind: 'step' }),
];

describe('what waits for me', () => {
  it('groups_the_items_overdue_first_by_the_day_in_dubai', async () => {
    await renderApp({ path: '/my-work', work: fakeWork(items()) });

    expect(await group(/^Overdue/)).toHaveLength(1);
    expect(await group(/^Today/)).toHaveLength(1);
    expect(await group(/^Coming up/)).toHaveLength(1);
    expect(await group(/^No due date/)).toHaveLength(1);
    const work = screen.getByRole('region', { name: 'Waiting for you' });
    const headings = within(work).getAllByRole('heading', { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      'Overdue',
      'Today',
      'Coming up',
      'No due date',
    ]);
  });

  it('says_in_a_verb_what_to_do_and_names_the_record', async () => {
    await renderApp({ path: '/my-work', work: fakeWork(items()) });

    const late = await first(/^Overdue/);
    const link = within(late).getByRole('link', { name: 'Review: Stone sample 1' });
    expect(link).toHaveAttribute(
      'href',
      expect.stringContaining(`/projects/${TEST_PROJECT.projectId}/document-control/submittals/`),
    );
    expect(late).toHaveTextContent('Submittal');
    expect(late).toHaveTextContent('MT1-MAS-0001');
    expect(late).toHaveTextContent(TEST_PROJECT.name);
    expect(late).toHaveTextContent('Overdue · 18 Dec 2026');
    const check = await first(/^Coming up/);
    expect(check).toHaveTextContent('Check and forward: Stone sample 3');
    const other = await first(/^No due date/);
    expect(other).toHaveTextContent('Act on your step: Stone sample 4');
  });

  it('says_what_to_do_with_a_record_sent_back', async () => {
    await renderApp({
      path: '/my-work',
      work: fakeWork([
        testWorkItem(1, { kind: 'resubmitReturned' }),
        testWorkItem(2, { kind: 'resubmitRejected' }),
      ]),
    });

    const rows = await group(/^No due date/);
    expect(rows[0]).toHaveTextContent('Revise and resubmit: Stone sample 1');
    expect(rows[1]).toHaveTextContent('Rejected, send a new revision: Stone sample 2');
  });

  it('keeps_a_title_in_its_own_direction_inside_the_sentence', async () => {
    await renderApp({
      path: '/my-work',
      language: 'ar',
      work: fakeWork([testWorkItem(1, { record: { title: 'Door set (FD60) - 2' } })]),
    });

    const title = await screen.findByText('Door set (FD60) - 2');
    expect(title.tagName).toBe('BDI');
    expect(title.closest('a')).toHaveAccessibleName('راجعوا: Door set (FD60) - 2');
  });

  it('reads_on_when_every_item_of_the_first_page_is_hidden', async () => {
    const work = fakeWork([testWorkItem(1)]);
    work.pageSize = 2;
    work.hiddenFirst = 4;
    await renderApp({ path: '/my-work', work });

    expect(await group(/^No due date/)).toHaveLength(1);
    expect(
      screen.queryByRole('heading', { name: 'Nothing waits for you' }),
    ).not.toBeInTheDocument();
  });

  it('keeps_the_focus_when_there_is_no_more_to_show', async () => {
    const user = userEvent.setup();
    const work = fakeWork(items());
    work.pageSize = 2;
    await renderApp({ path: '/my-work', work });
    await group(/^Overdue/);

    await user.click(screen.getByRole('button', { name: 'Show more work' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Show more work' })).not.toBeInTheDocument();
    });
    // The first of what came: the reader goes on where they were.
    expect(screen.getByRole('link', { name: 'Check and forward: Stone sample 3' })).toHaveFocus();
  });

  it('offers_no_link_to_a_record_without_a_screen', async () => {
    await renderApp({
      path: '/my-work',
      work: fakeWork([
        testWorkItem(1, {
          record: { deepLink: `/projects/${TEST_PROJECT.projectId}/rfis/1` },
        }),
      ]),
    });

    const row = await first(/^No due date/);
    expect(within(row).queryByRole('link')).not.toBeInTheDocument();
    expect(row).toHaveTextContent('Review: Stone sample 1');
  });

  it('says_how_many_wait_and_how_many_are_overdue', async () => {
    await renderApp({ path: '/my-work', work: fakeWork(items()) });

    expect(await screen.findByText('4 waiting, 1 overdue')).toBeInTheDocument();
  });

  it('says_that_nothing_waits', async () => {
    await renderApp({ path: '/my-work', work: fakeWork([]) });

    expect(
      await screen.findByRole('heading', { name: 'Nothing waits for you' }),
    ).toBeInTheDocument();
  });

  it('shows_that_it_is_loading', async () => {
    const work = fakeWork([]);
    work.isListSilent = true;
    await renderApp({ path: '/my-work', work });

    expect(await screen.findByText('Loading your work…')).toHaveAttribute('role', 'status');
  });

  it('fails_and_retries_by_itself_while_the_updates_still_show', async () => {
    const user = userEvent.setup();
    const work = fakeWork(items());
    work.failures[listWorkItemsRoute.operationId] = refusal(
      500,
      'INTERNAL_ERROR',
      listWorkItemsRoute.operationId,
    );
    await renderApp({ path: '/my-work', work, updates: fakeUpdates([testUpdate(1)]) });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Your work could not be loaded');
    expect(await screen.findByRole('list', { name: 'Updates' })).toBeInTheDocument();

    work.failures = {};
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await group(/^Overdue/)).toHaveLength(1);
  });

  it('says_so_when_the_person_may_not_see_their_work', async () => {
    const work = fakeWork(items());
    for (const route of [listWorkItemsRoute, countWorkItemsRoute]) {
      work.failures[route.operationId] = refusal(403, 'FORBIDDEN', route.operationId);
    }
    await renderApp({ path: '/my-work', work });

    expect(
      await screen.findByRole('heading', { name: 'You cannot see a work list' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/waiting,/)).not.toBeInTheDocument();
  });

  it('reads_more_when_asked_and_keeps_the_groups', async () => {
    const user = userEvent.setup();
    const work = fakeWork(items());
    work.pageSize = 2;
    await renderApp({ path: '/my-work', work });
    expect(await group(/^Overdue/)).toHaveLength(1);
    expect(screen.queryByRole('region', { name: /^Coming up/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show more work' }));

    expect(await group(/^Coming up/)).toHaveLength(1);
  });

  it('is_read_again_when_something_new_arrives', async () => {
    const work = fakeWork([]);
    const updates = fakeUpdates([]);
    const app = await renderApp({ path: '/my-work', work, updates });
    await screen.findByRole('heading', { name: 'Nothing waits for you' });

    work.items = [testWorkItem(1)];
    updates.items = [testUpdate(1)];
    await app.queryClient.refetchQueries({
      predicate: (query) => query.queryKey.at(-1) === 'count',
    });

    await waitFor(async () => {
      expect(await group(/^No due date/)).toHaveLength(1);
    });
  });

  it('asks_the_server_in_the_language_of_the_screen', async () => {
    const app = await renderApp({ path: '/my-work', language: 'ar', work: fakeWork(items()) });

    expect(await screen.findByRole('region', { name: /^متأخرة/ })).toBeInTheDocument();
    expect(screen.getByText('4 بانتظاركم، 1 متأخرة')).toBeInTheDocument();
    const call = app.api.call.mock.calls.find(
      ([route]) => route.operationId === listWorkItemsRoute.operationId,
    );
    expect(call?.[1]).toMatchObject({ query: { language: 'ar' } });
  });

  it('has_no_serious_accessibility_violation', async () => {
    await renderApp({
      path: '/my-work',
      work: fakeWork(items()),
      updates: fakeUpdates([testUpdate(1)]),
    });
    await group(/^Overdue/);
    await screen.findByRole('list', { name: 'Updates' });

    expect(await seriousViolations()).toEqual([]);
  });
});
