import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../test/axe';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { dashboardClient, fakeDashboard, testWidget, testWorkRow } from '../../test/fake-dashboard';
import { renderApp } from '../../test/render-app';

const PATH = `/projects/${TEST_PROJECT.projectId}/dashboard`;

const story = () =>
  fakeDashboard(
    [
      testWidget('W05', 'Open RFIs'),
      testWidget('W06', 'Submittals status'),
      testWidget('W07', 'Inspections'),
      testWidget('W08', 'NCRs'),
      testWidget('W27', 'Drawing register status'),
      testWidget('W32', 'Approval queue'),
    ],
    {
      W05: {
        value: 7,
        figures: [
          { key: 'awaitingAnswer', value: 4 },
          { key: 'overdue', value: 2 },
        ],
      },
      W06: {
        value: 0,
        figures: [
          { key: 'approved', value: 5 },
          { key: 'reviewLate', value: 0 },
        ],
      },
      W07: {
        value: 3,
        figures: [
          { key: 'toBook', value: 1 },
          { key: 'booked', value: 2 },
          { key: 'sentBack', value: 0 },
          { key: 'approved', value: 9 },
          { key: 'rejected', value: 1 },
        ],
      },
      W08: {
        value: 2,
        figures: [
          { key: 'toAnswer', value: 1 },
          { key: 'answerLate', value: 1 },
        ],
      },
      W27: {
        value: 0,
        figures: [
          { key: 'published', value: 0 },
          { key: 'inProgress', value: 0 },
        ],
      },
      W32: {
        items: [testWorkRow(1, { dueAt: '2000-01-01T06:00:00.000000Z', overdue: true })],
        hasMore: false,
      },
    },
  );

const open = (language: 'en' | 'ar' = 'en') =>
  renderApp({
    path: PATH,
    language,
    permissions: ['dashboard:view', 'wir:view'],
    apiClient: dashboardClient(story()),
  });

const region = async (name: string) => within(await screen.findByRole('region', { name }));
type Region = Awaited<ReturnType<typeof region>>;

/** The number written beside a label. */
const figureOf = (card: Region, label: string) =>
  card.getByText(label).closest('div')?.querySelector('dd');

describe('the register widgets', () => {
  it('shows the headline and each figure, and opens the register', async () => {
    await open();

    const rfis = await region('Open RFIs');
    expect(await rfis.findByText('Awaiting an answer')).toBeVisible();
    expect(figureOf(rfis, 'Open')).toHaveTextContent('7');
    expect(figureOf(rfis, 'Awaiting an answer')).toHaveTextContent('4');
    expect(rfis.getByRole('link', { name: 'Open the register: Open RFIs' })).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/document-control/rfis`,
    );
  });

  it('names the stages of an inspection request and opens its register', async () => {
    await open();

    const inspections = await region('Inspections');
    expect(await inspections.findByText('Waiting for a time')).toBeVisible();
    expect(figureOf(inspections, 'Awaiting inspection')).toHaveTextContent('3');
    expect(figureOf(inspections, 'Booked')).toHaveTextContent('2');
    expect(figureOf(inspections, 'Rejected')).toHaveTextContent('1');
    expect(
      inspections.getByRole('link', { name: 'Open the register: Inspections' }),
    ).toHaveAttribute('href', `/projects/${TEST_PROJECT.projectId}/quality`);
  });

  it('names the stages of a non-conformance report and links no screen that is not there', async () => {
    await open();

    const ncrs = await region('NCRs');
    expect(await ncrs.findByText('Answer past due')).toBeVisible();
    expect(figureOf(ncrs, 'Open reports')).toHaveTextContent('2');
    expect(figureOf(ncrs, 'Waiting for an answer')).toHaveTextContent('1');
    expect(ncrs.queryByRole('link')).not.toBeInTheDocument();
  });

  it('marks a figure as late only when something is late', async () => {
    await open();

    const rfis = await region('Open RFIs');
    expect(await rfis.findByText('Past due')).toHaveClass('text-critical');
    const submittals = await region('Submittals status');
    expect(await submittals.findByText('Review late')).not.toHaveClass('text-critical');
    expect(figureOf(submittals, 'In review')).toHaveTextContent('0');
  });

  it('says so when a register holds nothing, in place of a row of zeros', async () => {
    await open();

    const drawings = await region('Drawing register status');
    expect(await drawings.findByText('No drawings yet')).toBeVisible();
    expect(drawings.queryByRole('link')).toBeNull();
  });

  it('counts the days past the date of each step that waits for approval', async () => {
    await open();

    const queue = await region('Approval queue');
    expect(await queue.findByRole('link', { name: 'Review: Stone sample 1' })).toBeVisible();
    expect(queue.getByText(/^[\d,]+ days ago$/)).toBeVisible();
  });

  it('speaks Arabic, with Latin digits', async () => {
    await open('ar');

    const rfis = await region('Open RFIs (ar)');
    expect(await rfis.findByText('بانتظار الرد')).toBeVisible();
    expect(figureOf(rfis, 'بانتظار الرد')).toHaveTextContent('4');
    const queue = await region('Approval queue (ar)');
    expect(await queue.findByText(/^قبل [\d,]+ يوم/)).toBeVisible();
  });

  it('has no serious accessibility fault', async () => {
    await open();

    await (await region('Open RFIs')).findByText('Past due');

    expect(await seriousViolations()).toEqual([]);
  });
});

describe('a register that could not be refreshed', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-22T10:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not go on saying that the register is empty', async () => {
    const fake = story();
    await renderApp({
      path: PATH,
      permissions: ['dashboard:view'],
      apiClient: dashboardClient(fake),
    });
    const drawings = await region('Drawing register status');
    expect(await drawings.findByText('No drawings yet')).toBeVisible();

    fake.failures['W27'] = refusal(503, 'UNAVAILABLE', 'getWidgetData');
    await act(() => vi.advanceTimersByTimeAsync(3 * 60_000));

    expect(drawings.getByText('This may be out of date')).toBeVisible();
    expect(drawings.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
