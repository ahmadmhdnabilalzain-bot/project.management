/**
 * The dashboard's widgets through real sessions: each answers with the rights of the person who
 * asks, and one with no source yet says so. Client, consultant, contractor and a second
 * contractor that must learn nothing.
 */
import { randomUUID } from 'node:crypto';
import {
  DASHBOARD_TEMPLATES,
  type DefaultDashboard,
  type WidgetData,
  type WorkListWidget,
} from '@pm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BASE,
  browsers,
  call,
  decide,
  join,
  run,
  sent,
  startWorld,
  stopWorld,
  type Person,
  userOf,
} from './support/submittal-world.js';

beforeAll(async () => {
  await startWorld();
  await join('manager');
  await join('rivalManager');
  await join('designManager');
});
afterAll(stopWorld);

beforeEach(async () => {
  // Every test starts with nothing waiting: neither a step nor a record sent back.
  await run(`update work_item set status = 'cancelled', closed_at = now() where status = 'open'`);
  await run(
    `update submittal_revisions set state = 'approved' where state in ('returned', 'rejected')`,
  );
});

/** The client, the consultant and both contractors, in the roles that hold "ball in court". */
const WITH_BALL = ['developer', 'resident', 'manager', 'rivalManager'] as const;

const dashboard = async (who: Person): Promise<DefaultDashboard> => {
  const response = await call(who, 'GET', `${BASE}/dashboards/default`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<DefaultDashboard>();
};

const widget = (who: Person, id: string, query = '') =>
  call(who, 'GET', `${BASE}/widgets/${id}/data${query}`);

async function workList(who: Person, id: 'W01' | 'W02', query = ''): Promise<WorkListWidget> {
  const response = await widget(who, id, query);
  expect(response.statusCode, response.body).toBe(200);
  const answer = response.json<WidgetData>();
  if (answer.status !== 'ready') throw new Error(`${id} is ${answer.status}`);
  return answer.data as unknown as WorkListWidget;
}

const records = async (who: Person, id: 'W01' | 'W02') =>
  (await workList(who, id)).items.map((item) => item.recordId);

describe('which widgets a person is offered', () => {
  it.each(WITH_BALL)('offers %s the built widgets and marks the rest as not built', async (who) => {
    const { widgets } = await dashboard(who);
    const status = new Map(widgets.map((entry) => [entry.id, entry.status]));

    expect(status.get('W01')).toBe('ready');
    expect(status.get('W02')).toBe('ready');
    expect(status.get('W22')).toBe('not_built');
    // Later releases are not offered at all.
    expect(status.has('W13')).toBe(false);
    expect(status.has('W29')).toBe(false);
  });

  it.each(['engineer', 'checker', 'rival'] as const)(
    'leaves out for %s a widget whose permission the role does not hold',
    async (who) => {
      const ids = (await dashboard(who)).widgets.map((entry) => entry.id);

      expect(ids).toContain('W01');
      expect(ids).not.toContain('W02');
      expect((await widget(who, 'W02')).statusCode).toBe(404);
    },
  );
});

describe('the money widgets', () => {
  // The audience of a commercial widget is by party type, not by the company's class (L-039).
  const offersVariations = async (who: Person) =>
    (await dashboard(who)).widgets.some((entry) => entry.id === 'W15');

  it('are offered to the client and the main contractor', async () => {
    expect(await offersVariations('developer')).toBe(true);
    expect(await offersVariations('manager')).toBe(true);
  });

  it('are not offered to the consultant or to another contractor', async () => {
    expect(await offersVariations('resident')).toBe(false);
    expect(await offersVariations('rivalManager')).toBe(false);
    expect((await widget('resident', 'W15')).statusCode).toBe(404);
  });
});

describe('the order and the choice of widgets', () => {
  it.each([
    ['developer', 'developer'],
    ['resident', 'lead_consultant'],
    ['manager', 'main_contractor'],
    ['rivalManager', 'enabling_contractor'],
  ] as const)('are for %s those of the %s template, in its order', async (who, partyType) => {
    const shown = (await dashboard(who)).widgets.map((entry) => entry.id);
    const template = DASHBOARD_TEMPLATES[partyType] ?? [];

    expect(shown.length).toBeGreaterThan(2);
    expect(shown).toEqual(template.filter((id) => shown.includes(id)));
  });
});

describe('a widget with no source', () => {
  it('says so and carries no number', async () => {
    const response = await widget('resident', 'W06');

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({ widgetId: 'W06', widgetVersion: 1, status: 'not_built' });
  });
});

describe('what is not there for the caller', () => {
  it.each(['W99', 'W13', 'W1', 'abc'])('answers 404 for the widget %s', async (id) => {
    expect((await widget('developer', id)).statusCode).toBe(404);
  });

  it('answers 404 for a project the caller has no seat on', async () => {
    const other = `/api/v1/projects/${randomUUID()}`;

    for (const url of [`${other}/dashboards/default`, `${other}/widgets/W01/data`]) {
      expect((await call('developer', 'GET', url)).statusCode, url).toBe(404);
    }
  });

  it('answers 401 without a session', async () => {
    const browser = browsers.get('developer');
    if (browser === undefined) throw new Error('developer is not signed in');
    const held = new Map(browser.jar);
    browser.jar.clear();
    try {
      const response = await browser.request('GET', `${BASE}/dashboards/default`);
      expect(response.statusCode).toBe(401);
    } finally {
      for (const [name, value] of held) browser.jar.set(name, value);
    }
  });

  it('refuses a filter the widget cannot apply, instead of ignoring it', async () => {
    const response = await widget('developer', 'W01', '?dateFrom=2026-01-01&dateTo=2026-02-01');

    expect(response.statusCode, response.body).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('My Work and ball in court', () => {
  it('shows a step to those who hold it and to their company, and to nobody else', async () => {
    const id = await sent();

    expect(await records('checker', 'W01')).toEqual([id]);
    expect(await records('manager', 'W02')).toEqual([id]);
    for (const who of ['developer', 'resident', 'designManager', 'rivalManager'] as const) {
      expect(await records(who, 'W02'), who).toEqual([]);
    }
  });

  it('moves the ball with the decision, and shows it to a colleague who holds nothing', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    // The design manager holds the review too: without its own step the resident holds nothing.
    await run(
      `update work_item set status = 'cancelled', closed_at = now()
        where record_id = $1 and status = 'open' and owner_user_id = $2`,
      [id, userOf('resident')],
    );

    expect(await records('manager', 'W02')).toEqual([]);
    expect(await records('resident', 'W01')).toEqual([]);
    expect(await records('resident', 'W02')).toEqual([id]);
    // Same company, another trade: the record is not theirs to open.
    expect(await records('mechanical', 'W02')).toEqual([]);
  });

  it('describes the record in the language asked for', async () => {
    const id = await sent();

    const { items, hasMore } = await workList('checker', 'W01', '?language=ar');

    expect(hasMore).toBe(false);
    expect(items[0]).toMatchObject({
      recordId: id,
      recordType: 'submittal',
      kind: 'contractorCheck',
      typeLabel: 'تقديم',
      overdue: false,
      dueAt: null,
    });
  });

  it('counts a record held by two colleagues once', async () => {
    const id = await sent();
    const held = await run(`select 1 from work_item where record_id = $1 and status = 'open'`, [
      id,
    ]);

    expect(held.rowCount).toBeGreaterThan(1);
    expect(await records('manager', 'W02')).toEqual([id]);
  });
});
