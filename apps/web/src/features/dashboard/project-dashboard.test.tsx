import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  dashboardClient,
  fakeDashboard,
  testCourtRow,
  testWidget,
  testWorkRow,
} from '../../test/fake-dashboard';
import { renderApp } from '../../test/render-app';

const PATH = `/projects/${TEST_PROJECT.projectId}/dashboard`;

const story = () =>
  fakeDashboard(
    [
      testWidget('W01', 'My Work'),
      testWidget('W02', 'Ball in court'),
      testWidget('W06', 'Submittals status', 'not_built'),
    ],
    {
      W01: {
        items: [testWorkRow(1, { overdue: true, dueAt: '2026-12-18T06:00:00.000000Z' })],
        hasMore: false,
      },
      W02: { items: [], hasMore: false },
    },
  );

const open = (fake = story(), language: 'en' | 'ar' = 'en') =>
  renderApp({
    path: PATH,
    language,
    permissions: ['dashboard:view'],
    apiClient: dashboardClient(fake),
  });

const region = async (name: string) => within(await screen.findByRole('region', { name }));

describe("a project's dashboard", () => {
  it('shows each built widget with its own records, opening the record', async () => {
    await open();

    const mine = await region('My Work');
    const link = await mine.findByRole('link', { name: 'Review: Stone sample 1' });
    expect(link).toHaveAttribute('href', expect.stringContaining('/document-control/submittals/'));
    expect(mine.queryByText(TEST_PROJECT.name)).toBeNull();
    const court = await region('Ball in court');
    expect(await court.findByText('Nothing is waiting')).toBeVisible();
  });

  it('says who holds each item and since when, and asks nothing of the reader', async () => {
    const fake = story();
    fake.lists['W02'] = {
      items: [testCourtRow(2, { holders: ['Gulf Build Contracting', 'Gulf Design Consultants'] })],
      hasMore: false,
    };
    await open(fake);

    const court = await region('Ball in court');
    const link = await court.findByRole('link', { name: 'Stone sample 2' });
    expect(link).toHaveAccessibleDescription(
      /With Gulf Build Contracting and Gulf Design Consultants · since\s10\sDec\s2026/,
    );
    expect(court.queryByText(/Review:/)).toBeNull();
  });

  it("names the reader's own colleagues beside their company", async () => {
    const fake = story();
    fake.lists['W02'] = {
      items: [
        testCourtRow(2, {
          holders: ['Gulf Build Contracting'],
          people: ['Omar Noor', 'Sara Ali'],
        }),
      ],
      hasMore: false,
    };
    await open(fake);

    const court = await region('Ball in court');
    const link = await court.findByRole('link', { name: 'Stone sample 2' });
    expect(link).toHaveAccessibleDescription(
      /With Gulf Build Contracting \(Omar Noor and Sara Ali\) · since/,
    );
  });

  it('says so when a step names no company', async () => {
    const fake = story();
    fake.lists['W02'] = { items: [testCourtRow(2, { holders: [] })], hasMore: false };
    await open(fake);

    const court = await region('Ball in court');
    expect(await court.findByText(/No company named/)).toBeVisible();
  });

  it('is in the menu of the project', async () => {
    await open();

    const [link] = await screen.findAllByRole('link', { name: 'Dashboard' });
    expect(link).toHaveAttribute('href', PATH);
  });

  it('does not show a widget that is not built', async () => {
    await open();

    await region('My Work');
    expect(screen.queryByText('Submittals status')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Not on this page yet' })).toBeNull();
  });

  it('says there is nothing to show when none of the widgets is built', async () => {
    await open(fakeDashboard([testWidget('W06', 'Submittals status', 'not_built')], {}));

    expect(await screen.findByText('Nothing is on your dashboard')).toBeVisible();
    expect(screen.queryByText('Submittals status')).toBeNull();
  });

  it('says that only the first records are shown, and leads to all of my work', async () => {
    const fake = story();
    fake.lists['W01'] = { items: [testWorkRow(1)], hasMore: true };
    await open(fake);

    const mine = await region('My Work');
    expect(await mine.findByRole('link', { name: 'All my work' })).toHaveAttribute(
      'href',
      '/my-work',
    );
  });

  it('lets one widget fail and be tried again while the others stand', async () => {
    const fake = story();
    fake.failures['W02'] = refusal(500, 'INTERNAL', 'getWidgetData');
    await open(fake);

    const court = await region('Ball in court');
    const retry = await court.findByRole('button', { name: 'Try again' });
    expect((await region('My Work')).getByRole('link', { name: /Stone sample 1/ })).toBeVisible();

    delete fake.failures['W02'];
    await userEvent.click(retry);
    expect(await court.findByText('Nothing is waiting')).toBeVisible();
  });

  it('says there is no dashboard for a role that is refused, with nothing to try again', async () => {
    const fake = story();
    fake.failures['getDefaultDashboard'] = refusal(403, 'FORBIDDEN', 'getDefaultDashboard');
    await open(fake);

    expect(await screen.findByText('You have no dashboard on this project')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('says so when the page itself cannot be read', async () => {
    const fake = story();
    fake.failures['getDefaultDashboard'] = refusal(500, 'INTERNAL', 'getDefaultDashboard');
    await open(fake);

    expect(await screen.findByText('The dashboard could not be loaded')).toBeVisible();
  });

  it('is in Arabic with the server titles in Arabic', async () => {
    await open(story(), 'ar');

    expect(await screen.findByRole('region', { name: 'My Work (ar)' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 1, name: 'لوحة المتابعة' })).toBeVisible();
  });

  it('has no serious accessibility fault', async () => {
    await open();
    await (await region('My Work')).findByRole('link', { name: /Stone sample 1/ });

    expect(await seriousViolations()).toEqual([]);
  });
});
