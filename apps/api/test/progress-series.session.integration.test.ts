/**
 * `GET .../progress/s-curve` behind real sessions: the principal of every request is built by
 * `SessionPrincipalSource`, once for every company around a project.
 */
import { randomUUID } from 'node:crypto';
import { progressSeriesSchema } from '@pm/contracts';
import { addDays } from '@pm/progress';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CastKey,
  NODES,
  OTHER_PROJECT,
  PROJECT,
  type PlanWorld,
  startPlanWorld,
  TENANT,
} from './support/plan-world.js';
import { Browser, ORIGIN } from './support/auth-session-harness.js';
import { seatsOn } from './support/seats.js';
import { deliverProgressEvents } from './support/series-delivery.js';
import { planTheWorld } from './support/walk-plan.js';

let world: PlanWorld;
let outsider: Browser;
/** A resident engineer of the supervising consultant whose seat covers every discipline and area. */
let wholeResident: Browser;
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());

beforeAll(async () => {
  world = await startPlanWorld();
  // The main contractor carries out package A; nobody is named for package B.
  for (const node of [NODES.a1, NODES.a2]) {
    await world.run(
      `insert into wbs_progress_config
         (tenant_id, project_id, wbs_node_id, progress_method, responsible_org_id, created_by)
       values ($1, $2, $3, 'manual_percent', $4, $5)`,
      [TENANT, PROJECT, node, world.members.planner.organisationId, world.members.planner.userId],
    );
  }
  const people = seatsOn((text, values) => world.run(text, values), TENANT);
  const person = await people.seat(OTHER_PROJECT);
  outsider = new Browser(world.app);
  await outsider.signIn(person.subject);
  const resident = await people.colleague(PROJECT, world.members.resident, 'resident_engineer');
  await world.run(
    `update project_member_roles r set abac_conditions = '{"disciplines":"all","locations":"all"}'
       from project_members m where m.id = r.project_member_id and m.user_id = $1`,
    [resident.userId],
  );
  wholeResident = new Browser(world.app);
  await wholeResident.signIn(resident.subject);
  await planTheWorld(world, { start: addDays(TODAY, -60), finish: addDays(TODAY, 60) });
}, 180_000);

afterAll(async () => {
  await world.stop();
});

const status = async (who: CastKey, scope?: string): Promise<number> => {
  const path = `progress/s-curve${scope === undefined ? '' : `?scope=${scope}`}`;
  return (await world.call(who, 'GET', path)).statusCode;
};

const statuses = async (who: CastKey) => ({
  project: await status(who),
  a: await status(who, 'A'),
  b: await status(who, 'B'),
});

describe('who reads the S-curve', () => {
  const all = { project: 200, a: 200, b: 200 };
  const nothing = { project: 404, a: 404, b: 404 };

  it.each([
    // The developer owns the project; the main contractor's planner plans all of it.
    ['developer', all],
    ['planner', all],
    // No progress of this project is theirs to see here: the overview refuses them too.
    ['otherPlanner', nothing],
    ['consultantLead', nothing],
    ['resident', nothing],
    ['secondConsultant', nothing],
  ] as const)('answers the %s as the overview does', async (who, expected) => {
    const overview = await world.call(who, 'GET', 'progress/overview');

    await expect(statuses(who)).resolves.toEqual(expected);
    expect(overview.statusCode).toBe(expected.project);
  });

  it('does not tell a person of another project that the project exists', async () => {
    const response = await outsider.request('GET', `/api/v1/projects/${PROJECT}/progress/s-curve`);

    expect(response.statusCode, response.body).toBe(404);
  });

  it('wants a session', async () => {
    const response = await world.app.app.inject({
      method: 'GET',
      url: `/api/v1/projects/${PROJECT}/progress/s-curve`,
      headers: { 'x-request-id': randomUUID() },
    });

    expect(response.statusCode, response.body).toBe(401);
  });
});

describe('the curve of a claim that is then certified', () => {
  const figuresToday = async (browser: Browser) => {
    const response = await browser.request('GET', `/api/v1/projects/${PROJECT}/progress/s-curve`);
    expect(response.statusCode, response.body).toBe(200);
    const week = progressSeriesSchema
      .parse(response.json())
      .weeks.find((point) => point.weekEnding === TODAY);
    return [week?.claimedBp, week?.certifiedBp];
  };

  const post = (browser: Browser, path: string, body: object, ifMatch?: number) =>
    browser.request(
      'POST',
      `/api/v1/projects/${PROJECT}/progress/${path}`,
      {
        'x-pm-csrf': '1',
        origin: ORIGIN,
        'idempotency-key': `"${randomUUID()}"`,
        ...(ifMatch === undefined ? {} : { 'if-match': `"${String(ifMatch)}"` }),
      },
      undefined,
      body,
    );

  const deliver = () =>
    deliverProgressEvents({
      adminPool: world.fixture.adminPool,
      database: world.database,
      tenantId: TENANT,
      projectId: PROJECT,
    });

  const everyReader = async () => ({
    client: await figuresToday(world.members.developer.browser),
    consultant: await figuresToday(wholeResident),
    contractor: await figuresToday(world.members.planner.browser),
  });

  const same = (figures: readonly number[]) => ({
    client: figures,
    consultant: figures,
    contractor: figures,
  });

  it('is claimed by the contractor, certified by the consultant, and read by all three', async () => {
    await expect(everyReader()).resolves.toEqual(same([0, 0]));

    const claim = await post(world.members.planner.browser, 'entries', {
      wbsNodeId: NODES.a1,
      asOfDate: TODAY,
      manualBp: 5000,
    });
    expect(claim.statusCode, claim.body).toBe(201);
    await deliver();
    // Half of A1, which weighs 30%.
    await expect(everyReader()).resolves.toEqual(same([1500, 0]));

    const { id, rowVersion } = claim.json<{ id: string; rowVersion: number }>();
    const path = `entries/${id}/verifications`;
    const decision = await post(wholeResident, path, { status: 'accepted' }, rowVersion);
    expect(decision.statusCode, decision.body).toBe(201);
    await deliver();

    await expect(everyReader()).resolves.toEqual(same([1500, 1500]));
    await expect(status('otherPlanner')).resolves.toBe(404);
    await expect(status('secondConsultant')).resolves.toBe(404);
  });
});
