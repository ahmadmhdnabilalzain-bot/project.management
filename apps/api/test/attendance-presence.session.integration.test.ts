import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Muster } from '../src/modules/attendance-presence/presence.contract.js';
import {
  activeDevice,
  onRoster,
  post,
  startAttendanceScene,
  swipe,
} from './support/attendance-events-scene.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import {
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';
import { seatsOn } from './support/seats.js';

/** Every presence route as each party with a login, through its signed-in session. */
let fixture: ProjectStructureFixture;
let app: StartedAuthApp;

const ROUTES = ['presence', 'muster', 'late', 'absent', 'manpower'] as const;
const workerOf = (suffix: string) => `c0000000-0000-4000-8000-0000000000${suffix}`;

const seated = async (partyType: string, suffix: string) => {
  const people = seatsOn((text, values) => fixture.adminExec(text, values), TENANT_A);
  const person = await people.seat(PROJECT_A1);
  await fixture.adminExec(`update participants set party_type = $1 where id = $2`, [
    partyType,
    person.participantId,
  ]);
  await onRoster(workerOf(suffix), person.organisationId, person.organisationId, null);
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { ...person, browser };
};
type Seat = Awaited<ReturnType<typeof seated>>;

const get = (who: Seat, route: string) =>
  who.browser.request('GET', `/api/v1/projects/${PROJECT_A1}/attendance/${route}`);

let contractor: Seat;
let bystander: Seat;
let consultant: Seat;
let developer: Seat;

beforeAll(async () => {
  fixture = await startAttendanceScene();
  app = await startAuthApp({}, undefined, fixture.database);
  contractor = await seated('main_contractor', '21');
  bystander = await seated('main_contractor', '22');
  consultant = await seated('supervision_consultant', '23');
  developer = await seated('developer', '24');
  const gate = await activeDevice();
  await post(gate, [swipe(1, workerOf('21')), swipe(2, workerOf('23'))]);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.postgres.stop();
});

describe('the presence routes through a signed-in session', () => {
  it.each(ROUTES)('answers the holder on %s', async (route) => {
    const response = await get(contractor, route);

    expect(response.statusCode, response.body).toBe(200);
  });

  it('names a contractor its own worker on the muster, and nobody else’s', async () => {
    const own = (await get(contractor, 'muster')).json<Muster>();
    const names = own.lowAssurance.map((each) => [each.workerReference, each.person?.fullName]);

    expect(names).toContainEqual([workerOf('21'), 'Synthetic Person']);
    // Another company's worker at a gate the contractor does not run is not granted to it.
    expect(names.map(([reference]) => reference)).not.toContain(workerOf('23'));
  });

  it.each(ROUTES)('gives another contractor none of it on %s', async (route) => {
    const response = await get(bystander, route);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).not.toContain(workerOf('21'));
    expect(response.body).not.toContain(workerOf('23'));
  });

  it.each(ROUTES)('answers a consultant and a developer not found on %s', async (route) => {
    for (const who of [consultant, developer]) {
      const response = await get(who, route);

      expect(response.statusCode, response.body).toBe(404);
    }
  });

  it('answers a day that is no day with 400', async () => {
    const response = await get(contractor, 'late?day=2027-02-30');

    expect(response.statusCode, response.body).toBe(400);
  });
});

// Last, because these take companies off the project.
describe('a contractor that lost its place', () => {
  const SET_STATUS = 'update participants set status = $1 where id = $2';

  it('once suspended, still reads its own people and nobody else’s (RULINGS section 15)', async () => {
    await fixture.adminExec(SET_STATUS, ['suspended', contractor.participantId]);

    for (const route of ROUTES) {
      const response = await get(contractor, route);

      expect(response.statusCode, response.body).toBe(200);
      expect(response.body).not.toContain(workerOf('23'));
    }
    expect((await get(contractor, 'muster')).body).toContain(workerOf('21'));
  });

  it('cannot be removed while it alone holds records', async () => {
    const removal = fixture.adminExec(SET_STATUS, ['removed', contractor.participantId]);

    await expect(removal).rejects.toThrow('only originator');
  });

  it('once removed, is answered not found by every route', async () => {
    // Without records the removal goes through as it stands.
    await fixture.adminExec(SET_STATUS, ['removed', bystander.participantId]);
    // With records only a hand-over allows it; forced here to prove the read side on its own.
    await fixture.adminExec(
      `begin; set local session_replication_role = replica;
       update participants set status = 'removed' where id = '${contractor.participantId}';
       commit`,
    );

    for (const who of [bystander, contractor]) {
      for (const route of ROUTES) {
        const response = await get(who, route);

        expect(response.statusCode, `${route} ${response.body}`).toBe(404);
      }
    }
  });
});
