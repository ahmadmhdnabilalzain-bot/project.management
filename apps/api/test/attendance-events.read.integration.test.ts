import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttendanceEventList } from '../src/modules/attendance-events/attendance-event.contract.js';
import { listAttendanceEvents } from '../src/modules/attendance-events/attendance-event.list.js';
import { RequestValidationError } from '../src/platform/errors/request-validation.error.js';
import { systemClock } from '../src/platform/events/clock.js';
import { CursorSigner } from '../src/platform/http/cursor/signed-cursor.js';
import {
  AS_CONSULTANT,
  CONSULTANT,
  CONSULTANT_APPROVER,
  MAIN,
  SPECIALIST,
  WORKERS,
  activeDevice,
  callersOf,
  onRoster,
  post,
  startAttendanceScene,
  swipe,
} from './support/attendance-events-scene.js';
import { Browser, closeAuthApps, startAuthApp } from './support/auth-session-harness.js';
import {
  ACTOR,
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';
import { seatsOn } from './support/seats.js';

/** Who reads attendance events, and who is named in them: the list and its route (M10-2a). */
const OTHER_PERSON = 'b9000000-0000-4000-8000-000000000042';
let fixture: ProjectStructureFixture;

beforeAll(async () => {
  fixture = await startAttendanceScene();
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.postgres.stop();
});

const cursors = new CursorSigner(Buffer.alloc(32, 7), systemClock);

describe('the event list', () => {
  const list = (
    orgId: string,
    query: { limit?: number; cursor?: string; day?: string } = {},
    userId = ACTOR,
  ) =>
    listAttendanceEvents(
      fixture.database,
      cursors,
      { tenantId: TENANT_A, orgId, userId },
      PROJECT_A1,
      { limit: 100, ...query },
    );

  it('refuses the cursor of another person of the same company', async () => {
    const device = await activeDevice();
    await post(device, [swipe(1, WORKERS.main), swipe(2, WORKERS.main)]);
    const { nextCursor } = await list(MAIN, { limit: 1 });

    await expect(list(MAIN, { limit: 1, cursor: nextCursor ?? '' }, OTHER_PERSON)).rejects.toThrow(
      RequestValidationError,
    );
    await expect(list(MAIN, { limit: 1, cursor: nextCursor ?? '' })).resolves.toMatchObject({
      items: [expect.anything()],
    });
  });

  it('names the person to the holder only', async () => {
    const device = await activeDevice(AS_CONSULTANT, CONSULTANT_APPROVER);
    await post(device, [swipe(1, WORKERS.main)]);
    const onDevice = async (orgId: string) =>
      (await list(orgId)).items.filter((item) => item.deviceId === device.id);

    expect(await onDevice(MAIN)).toMatchObject([
      { person: { workerId: WORKERS.main, fullName: 'Synthetic Person' } },
    ]);
    expect(await onDevice(CONSULTANT)).toEqual([]);

    const contractorGate = await activeDevice();
    await post(contractorGate, [swipe(1, WORKERS.consultant)]);
    const seenByMain = (await list(MAIN)).items.find((item) => item.deviceId === contractorGate.id);
    expect(seenByMain).toMatchObject({ person: null, employerOrganisationId: CONSULTANT });
  });

  it('takes no day before any attendance', async () => {
    await expect(list(MAIN, { day: '2000-01-01' })).resolves.toMatchObject({ items: [] });
  });

  it('pages newest first without repeating or skipping, and filters by UAE day', async () => {
    const device = await activeDevice();
    // 23:30 on the 1st and 00:30 on the 2nd in the UAE; two share one instant.
    await post(device, [
      swipe(1, WORKERS.main, { deviceTime: '2030-05-01T19:30:00.000Z' }),
      swipe(2, WORKERS.main, { deviceTime: '2030-05-01T20:30:00.000Z' }),
      swipe(3, WORKERS.main, { deviceTime: '2030-05-01T20:30:00.000Z' }),
    ]);

    const second = await list(MAIN, { day: '2030-05-02' });
    const first = await list(MAIN, { day: '2030-05-01' });
    expect([first.items.length, second.items.length]).toEqual([1, 2]);

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list(MAIN, {
        limit: 1,
        day: '2030-05-02',
        ...(cursor === undefined ? {} : { cursor }),
      });
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen).toEqual(second.items.map((item) => item.id));
  });
});

const seated = async (
  app: Awaited<ReturnType<typeof startAuthApp>>,
  partyType: string,
  workerId: string,
) => {
  const people = seatsOn((text, values) => fixture.adminExec(text, values), TENANT_A);
  const person = await people.seat(PROJECT_A1);
  await fixture.adminExec(`update participants set party_type = $1 where id = $2`, [
    partyType,
    person.participantId,
  ]);
  await onRoster(workerId, person.organisationId, person.organisationId, null);
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { ...person, browser };
};

const eventsOf = async (browser: Browser, deviceId: string) => {
  const response = await browser.request(
    'GET',
    `/api/v1/projects/${PROJECT_A1}/attendance/events?limit=100`,
  );
  expect(response.statusCode, response.body).toBe(200);
  return response
    .json<AttendanceEventList>()
    .data.filter((item) => item.deviceId === deviceId)
    .map((item) => [item.workerReference.slice(-2), item.person?.fullName ?? null]);
};

describe('the events route through a signed-in session', () => {
  it('brings a main contractor no worker of the other from a record-only gate, either way', async () => {
    const app = await startAuthApp({}, undefined, fixture.database);
    const first = await seated(app, 'main_contractor', 'c0000000-0000-4000-8000-000000000014');
    const second = await seated(app, 'main_contractor', 'c0000000-0000-4000-8000-000000000015');

    for (const [enroller, other, mapped] of [
      [first, second, '15'],
      [second, first, '14'],
    ] as const) {
      const gate = await activeDevice(...callersOf(enroller.organisationId), {
        ownerOrganisationId: SPECIALIST,
      });
      await post(gate, [
        swipe(1, `c0000000-0000-4000-8000-0000000000${mapped}`),
        swipe(2, 'BADGE-99'),
      ]);

      expect(await eventsOf(enroller.browser, gate.id)).toEqual([['99', null]]);
      expect(await eventsOf(other.browser, gate.id)).toEqual([[mapped, 'Synthetic Person']]);
    }
  });

  it('answers a day before any attendance with 400, not an error of the database', async () => {
    const app = await startAuthApp({}, undefined, fixture.database);
    const contractor = await seated(app, 'main_contractor', 'c0000000-0000-4000-8000-000000000016');

    const response = await contractor.browser.request(
      'GET',
      `/api/v1/projects/${PROJECT_A1}/attendance/events?day=0000-01-01`,
    );

    expect(response.statusCode, response.body).toBe(400);
  });

  it('gives each contractor its own events only, and answers a consultant not found', async () => {
    const app = await startAuthApp({}, undefined, fixture.database);
    const contractor = await seated(app, 'main_contractor', 'c0000000-0000-4000-8000-000000000011');
    const consultant = await seated(
      app,
      'supervision_consultant',
      'c0000000-0000-4000-8000-000000000012',
    );
    const bystander = await seated(app, 'main_contractor', 'c0000000-0000-4000-8000-000000000013');
    const gate = await activeDevice();
    await post(gate, [
      swipe(1, 'c0000000-0000-4000-8000-000000000011'),
      swipe(2, 'c0000000-0000-4000-8000-000000000012'),
    ]);
    expect(await eventsOf(contractor.browser, gate.id)).toEqual([['11', 'Synthetic Person']]);
    // No consultant role may open a route that returns a person (named-people privacy section 4).
    const refused = await consultant.browser.request(
      'GET',
      `/api/v1/projects/${PROJECT_A1}/attendance/events`,
    );
    expect(refused.statusCode, refused.body).toBe(404);
    expect(await eventsOf(bystander.browser, gate.id)).toEqual([]);
  });
});
