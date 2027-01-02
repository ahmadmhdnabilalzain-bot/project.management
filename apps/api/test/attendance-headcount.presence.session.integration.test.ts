import {
  type DefaultDashboard,
  type LabourWidget,
  labourWidgetSchema,
  type WidgetData,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Headcount } from '../src/modules/attendance-headcount/headcount.contract.js';
import { onRoster, startAttendanceScene } from './support/attendance-events-scene.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import {
  PROJECT_A1,
  PROJECT_A2,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';
import { seatsOn } from './support/seats.js';
import { insertVerifiedSwipe } from './support/verified-swipe.js';

/**
 * The presence counts of the headcount, as each party through its signed-in session: numbers of
 * other companies only from five up and as of a quarter hour, the caller's own live and exact.
 */
const QUARTER_HOUR_MS = 15 * 60_000;
/** The smallest number that may be published. */
const THRESHOLD = 5;
const ABOVE = THRESHOLD + 1;
const SMALL_INSIDE = 2;
const OK = 200;
const NOT_FOUND = 404;
const [CONTRACTOR, SMALL, CONSULTANT, DEVELOPER] = [3, 4, 5, 6] as const;

let fixture: ProjectStructureFixture;
let app: StartedAuthApp;

const workerOf = (company: number, index: number) =>
  `c0000000-0000-4000-8000-000000000${company}${String(index).padStart(2, '0')}`;

const seated = async (partyType: string, role: string, company: number, deployed: number) => {
  const people = seatsOn((text, values) => fixture.adminExec(text, values), TENANT_A);
  const person = await people.seat(PROJECT_A1);
  await fixture.adminExec(`update participants set party_type = $1 where id = $2`, [
    partyType,
    person.participantId,
  ]);
  await fixture.adminExec(
    `update project_member_roles set role_key = $1
     where project_member_id in (select id from project_members where participant_id = $2)`,
    [role, person.participantId],
  );
  const workers = Array.from({ length: deployed }, (_, index) => workerOf(company, index));
  await Promise.all(
    workers.map((id) => onRoster(id, person.organisationId, person.organisationId, null)),
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { ...person, browser, workers };
};
type Seat = Awaited<ReturnType<typeof seated>>;

const headcount = async (who: Seat) => {
  const response = await who.browser.request(
    'GET',
    `/api/v1/projects/${PROJECT_A1}/attendance/headcount`,
  );
  expect(response.statusCode, response.body).toBe(OK);
  return { body: response.json<Headcount>(), text: response.body };
};
const lineOf = (body: Headcount, who: Seat) =>
  body.companies.find((each) => each.organisationId === who.organisationId);

let contractor: Seat;
let small: Seat;
let consultant: Seat;
let developer: Seat;

beforeAll(async () => {
  fixture = await startAttendanceScene();
  app = await startAuthApp({}, undefined, fixture.database);
  contractor = await seated('main_contractor', 'project_manager', CONTRACTOR, ABOVE);
  small = await seated('main_contractor', 'project_manager', SMALL, THRESHOLD);
  consultant = await seated('supervision_consultant', 'resident_engineer', CONSULTANT, 1);
  developer = await seated('developer', 'developer_representative', DEVELOPER, 0);
  // The last quarter hour, which is the instant the counts are taken at.
  const asOf = new Date(Math.floor(Date.now() / QUARTER_HOUR_MS) * QUARTER_HOUR_MS);
  const inside = [
    ...contractor.workers,
    ...small.workers.slice(0, SMALL_INSIDE),
    ...consultant.workers,
  ];
  await Promise.all(
    inside.map((workerId) =>
      insertVerifiedSwipe(fixture.postgres.adminPool, {
        tenantId: TENANT_A,
        projectId: PROJECT_A1,
        holderOrgId:
          [contractor, small, consultant].find((who) => who.workers.includes(workerId))
            ?.organisationId ?? '',
        workerId,
        direction: 'in',
        at: asOf,
      }),
    ),
  );
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.postgres.stop();
});

describe('presence counts in the headcount', () => {
  it('gives every party the published numbers, and no number under five', async () => {
    const seen = await Promise.all([contractor, small, consultant, developer].map(headcount));

    seen.forEach(({ body }) => {
      expect(lineOf(body, contractor)).toMatchObject({ deployed: ABOVE, onSiteNow: ABOVE });
      expect(lineOf(body, small)).toMatchObject({ deployed: THRESHOLD, onSiteNow: null });
      expect(body.total.onSiteNow).toBe(ABOVE);
      expect(body.presenceIncomplete).toBe(true);
      expect(Date.parse(body.asOf) % QUARTER_HOUR_MS).toBe(0);
    });
  });

  it('gives a company its own live count, exact however small, and nobody else’s', async () => {
    expect((await headcount(contractor)).body.own.onSiteNow).toBe(ABOVE);
    expect((await headcount(small)).body.own.onSiteNow).toBe(SMALL_INSIDE);
    expect((await headcount(consultant)).body.own.onSiteNow).toBe(1);
    expect((await headcount(developer)).body.own).toEqual({ onSiteNow: 0, presentToday: 0 });
  });

  it('carries no name and no worker', async () => {
    const { text } = await headcount(consultant);

    expect(text).not.toContain('Synthetic Person');
    expect(text).not.toContain(contractor.workers[0]);
  });
});

describe('the labour widget (W19)', () => {
  const widget = async (who: Seat) => {
    const response = await who.browser.request(
      'GET',
      `/api/v1/projects/${PROJECT_A1}/widgets/W19/data`,
    );
    expect(response.statusCode, response.body).toBe(OK);
    const answer = response.json<WidgetData>();
    if (answer.status !== 'ready') throw new Error('W19 is not ready');
    return { data: labourWidgetSchema.parse(answer.data), text: response.body };
  };

  const numbersOf = (line: Headcount['companies'][number] | LabourWidget['companies'][number]) => ({
    organisationId: line.organisationId,
    deployed: line.deployed,
    onSiteNow: line.onSiteNow,
    presentToday: line.presentToday,
  });

  it('shows every party the numbers of the headcount, with names, and nothing of its own', async () => {
    const { rows } = await fixture.postgres.adminPool.query<{ name_en: string }>(
      'select name_en from trade where tenant_id = $1',
      [TENANT_A],
    );
    const knownTrades = rows.map((row) => row.name_en);
    for (const who of [contractor, small, consultant, developer]) {
      const route = (await headcount(who)).body;
      const { data, text } = await widget(who);
      expect(data.total).toEqual(route.total);
      expect(data.others).toEqual(route.others);
      expect(data.incomplete).toBe(route.incomplete);
      expect(data.presenceIncomplete).toBe(route.presenceIncomplete);
      // The card lists the largest company first; the route's order is its own.
      expect(data.companies.map(numbersOf)).toEqual(
        route.companies.map(numbersOf).toSorted((a, b) => b.deployed - a.deployed),
      );
      for (const company of data.companies) {
        expect(company.nameEn).not.toBe('');
        expect(company.trades.every((trade) => trade.deployed >= THRESHOLD)).toBe(true);
        for (const trade of company.trades) expect(knownTrades).toContainEqual(trade.nameEn);
      }
      expect(data).not.toHaveProperty('own');
      for (const id of contractor.workers) expect(text).not.toContain(id);
    }
  });

  it('is offered on the landing page of a consultant', async () => {
    const response = await consultant.browser.request(
      'GET',
      `/api/v1/projects/${PROJECT_A1}/dashboards/default`,
    );
    const { widgets } = response.json<DefaultDashboard>();
    expect(widgets.find((one) => one.id === 'W19')?.status).toBe('ready');
  });

  it('answers nobody who is not on the project', async () => {
    const people = seatsOn((text, values) => fixture.adminExec(text, values), TENANT_A);
    const stranger = await people.seat(PROJECT_A2);
    const browser = new Browser(app);
    await browser.signIn(stranger.subject);
    const response = await browser.request(
      'GET',
      `/api/v1/projects/${PROJECT_A1}/widgets/W19/data`,
    );
    expect(response.statusCode).toBe(NOT_FOUND);
  });
});
