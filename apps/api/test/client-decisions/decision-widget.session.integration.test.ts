/**
 * W48, the client decisions card: what each company is shown is what its own log holds
 * (design `client-decisions-and-owner-brief.md` §5.1, dashboards design §3.2).
 */
import type { DecisionDetail, DecisionWidget, DefaultDashboard, WidgetData } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, dubaiDateOf } from '../../src/platform/calendar/civil-date.js';
import {
  call,
  type Person,
  startStoryWith,
  stopStory,
} from '../document-control/submittal-story.fixture.js';
import { sentDecision, withSignedApprovals } from './decision-story.fixture.js';

const DATA = '/widgets/W48/data';
const SOON = addDays(dubaiDateOf(new Date()), 3);
const ids: string[] = [];

const card = async (who: Person): Promise<DecisionWidget> => {
  const response = await call(who, 'GET', DATA);
  expect(response.statusCode, `${who} ${response.body}`).toBe(200);
  const answer = response.json<WidgetData>();
  expect(answer.status).toBe('ready');
  return (answer as Extract<WidgetData, { status: 'ready' }>).data as DecisionWidget;
};

beforeAll(async () => {
  await startStoryWith(withSignedApprovals);
  // Sent out of order, so that the order of the card is the card's own.
  const far: DecisionDetail = await sentDecision('manager', { dueDate: '2099-03-01' });
  const late = await sentDecision('manager', {
    dueDate: '2020-01-06',
    criticalToHandover: true,
    slipDaysPerDayLate: 1,
  });
  const soon = await sentDecision('manager', { dueDate: SOON });
  ids.push(late.id, soon.id, far.id);
});
afterAll(stopStory);

describe('the client decisions card', () => {
  it('lists the open decisions with the late one first, for all who hold a copy', async () => {
    for (const who of ['developer', 'manager', 'resident'] as const) {
      const shown = await card(who);
      expect(shown, who).toMatchObject({ open: 3, overdue: 1, dueNext7Days: 1, hasMore: false });
      expect(
        shown.items.map((item) => item.recordId),
        who,
      ).toEqual(ids);
      expect(shown.items[0], who).toMatchObject({ criticalToHandover: true, dueDate: '2020-01-06' });
      expect(shown.items[0]?.daysLate, who).toBe(shown.oldestOverdueDays);
      expect(shown.items[0]?.link, who).toContain(`/client-decisions/${ids[0] ?? ''}`);
    }
  });

  it('is empty for a company that holds none of them', async () => {
    expect(await card('stranger')).toEqual({
      open: 0,
      overdue: 0,
      dueNext7Days: 0,
      oldestOverdueDays: 0,
      maxDeclaredSlipDays: 0,
      items: [],
      hasMore: false,
    });
  });

  it('stands on the dashboard of the client', async () => {
    const response = await call('developer', 'GET', '/dashboards/default');
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<DefaultDashboard>().widgets).toContainEqual(
      expect.objectContaining({ id: 'W48', status: 'ready' }),
    );
  });

  it('refuses a filter it cannot apply', async () => {
    const response = await call('developer', 'GET', `${DATA}?dateFrom=2026-01-01&dateTo=2026-02-01`);
    expect(response.statusCode, response.body).toBe(400);
  });
});
