/**
 * `GET .../progress/s-curve` behind real sessions: the principal of every request is built by
 * `SessionPrincipalSource`, once for every company around a project.
 */
import { randomUUID } from 'node:crypto';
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
import { Browser } from './support/auth-session-harness.js';
import { seatsOn } from './support/seats.js';

let world: PlanWorld;
let outsider: Browser;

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
  const person = await seatsOn((text, values) => world.run(text, values), TENANT).seat(OTHER_PROJECT);
  outsider = new Browser(world.app);
  await outsider.signIn(person.subject);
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
