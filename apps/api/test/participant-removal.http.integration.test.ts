/**
 * Removing a company with its records, through the real sign-in (`SessionPrincipalSource`): the
 * host previews, names who receives the records, and removes. Attendance events are the records
 * the leaving company holds alone here: evidence for pay, which names nobody to the receiver.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttendanceEventList } from '../src/modules/attendance-events/attendance-event.contract.js';
import type {
  RemovalPreview,
  RemovalResult,
} from '../src/modules/tenancy/participant-removal.contract.js';
import {
  MAIN,
  activeDevice,
  callersOf,
  onRoster,
  post,
  startAttendanceScene,
  swipe,
} from './support/attendance-events-scene.js';
import { storedEvents } from './support/attendance-events-read.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { addParty, insertHeader } from './support/contract-fixtures.js';
import {
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';
import { seatsOn } from './support/seats.js';

let fixture: ProjectStructureFixture;
let app: StartedAuthApp;

beforeAll(async () => {
  fixture = await startAttendanceScene();
  app = await startAuthApp({}, undefined, fixture.database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.postgres.stop();
});

const run = (text: string, values: unknown[] = []) => fixture.adminExec(text, values);

/** A signed-in person whose company takes part as `partyType` with one role. */
async function seated(partyType: string, role: string, isHost = false) {
  const people = seatsOn(run, TENANT_A);
  const person = await people.seat(PROJECT_A1);
  // The host mark is set when a participation is made, so the seat is made again.
  const participantId = randomUUID();
  await run(
    `delete from project_member_roles`.concat(
      ` where project_member_id in (select id from project_members where participant_id = $1)`,
    ),
    [person.participantId],
  );
  await run(`delete from project_members where participant_id = $1`, [person.participantId]);
  await run(`delete from participants where id = $1`, [person.participantId]);
  await run(`update organisations set party_types = $2 where id = $1`, [
    person.organisationId,
    [partyType],
  ]);
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status, is_host)
     values ($1, $2, $3, $4, $5, 'active', $6)`,
    [participantId, TENANT_A, PROJECT_A1, person.organisationId, partyType, isHost],
  );
  const memberId = randomUUID();
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
     values ($1, $2, $3, $4, $5)`,
    [memberId, TENANT_A, PROJECT_A1, person.userId, participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key) values ($1, $2, $3)`,
    [TENANT_A, memberId, role],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { ...person, participantId, browser };
}

const removalUrl = (participantId: string) =>
  `/api/v1/projects/${PROJECT_A1}/participants/${participantId}/removal`;

const remove = (browser: Browser, participantId: string, payload: object, key = randomUUID()) =>
  browser.request(
    'POST',
    removalUrl(participantId),
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${key}"` },
    undefined,
    payload,
  );

const worker = () => randomUUID();

/** A company on the project with `swipes` swipes of its own worker at its own gate. */
async function contractorWithAttendance(swipes: number) {
  const leaving = await seated('main_contractor', 'project_manager');
  const workerId = worker();
  await onRoster(workerId, leaving.organisationId, leaving.organisationId, null);
  const gate = await activeDevice(...callersOf(leaving.organisationId));
  await post(
    gate,
    Array.from({ length: swipes }, (_, index) => swipe(index + 1, workerId)),
  );
  return { ...leaving, gate, workerId };
}

let host: Awaited<ReturnType<typeof seated>>;

beforeAll(async () => {
  host = await seated('developer', 'developer_representative', true);
});

describe('removing a company that alone holds records', () => {
  it('previews, refuses without a receiver or with the client side, then moves and removes', async () => {
    const leaving = await contractorWithAttendance(3);

    const preview = await host.browser.request('GET', removalUrl(leaving.participantId));
    expect(preview.statusCode, preview.body).toBe(200);
    const seen = preview.json<RemovalPreview>();
    expect(seen.records).toEqual([{ recordType: 'attendance_event', records: 3 }]);
    expect(seen.blockers).toEqual([]);
    expect(
      seen.receivers.filter((each) => [host.organisationId, MAIN].includes(each.organisationId)),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ organisationId: MAIN, blockedBy: null }),
        expect.objectContaining({
          organisationId: host.organisationId,
          blockedBy: 'NAMED_PEOPLE',
        }),
      ]),
    );

    const bare = await remove(host.browser, leaving.participantId, { reason: 'Left.' });
    expect(bare.statusCode, bare.body).toBe(409);
    expect(bare.json()).toMatchObject({ code: 'RECORDS_TO_HAND_OVER' });
    expect(bare.body).toContain('3 attendance_event');

    const toClient = await remove(host.browser, leaving.participantId, {
      reason: 'Left.',
      handOverTo: host.organisationId,
    });
    expect(toClient.statusCode, toClient.body).toBe(422);
    const untouched = await storedEvents(fixture, leaving.gate.id);
    expect(untouched.map((event) => event.grants)).toEqual(
      Array(3).fill([`${leaving.organisationId}:originator`]),
    );

    const key = randomUUID();
    const body = { reason: 'Left.', handOverTo: MAIN };
    const done = await remove(host.browser, leaving.participantId, body, key);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json<RemovalResult>()).toEqual({
      participantId: leaving.participantId,
      status: 'removed',
      handedOver: [{ recordType: 'attendance_event', records: 3 }],
    });

    // Nothing of the evidence is lost, and the company that left holds none of it.
    const moved = await storedEvents(fixture, leaving.gate.id);
    expect(moved.map((event) => event.grants)).toEqual(Array(3).fill([`${MAIN}:originator`]));

    const replay = await remove(host.browser, leaving.participantId, body, key);
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const again = await remove(host.browser, leaving.participantId, body);
    expect(again.statusCode, again.body).toBe(409);

    const read = await leaving.browser.request(
      'GET',
      `/api/v1/projects/${PROJECT_A1}/attendance/events`,
    );
    expect(read.statusCode).toBe(404);
  });

  it('gives the receiver the events without the names', async () => {
    const leaving = await contractorWithAttendance(1);
    const receiver = await seated('main_contractor', 'project_manager');

    const done = await remove(host.browser, leaving.participantId, {
      reason: 'Replaced.',
      handOverTo: receiver.organisationId,
    });
    expect(done.statusCode, done.body).toBe(200);

    const read = await receiver.browser.request(
      'GET',
      `/api/v1/projects/${PROJECT_A1}/attendance/events?limit=100`,
    );
    expect(read.statusCode, read.body).toBe(200);
    const items = read
      .json<AttendanceEventList>()
      .data.filter((item) => item.deviceId === leaving.gate.id);
    expect(items).toMatchObject([{ person: null, workerReference: leaving.workerId }]);
    expect(read.body).not.toContain('Synthetic Person');
  });

  it('removes a company that holds nothing alone, without a receiver', async () => {
    const leaving = await seated('main_contractor', 'project_manager');

    const done = await remove(host.browser, leaving.participantId, { reason: 'Finished.' });

    expect(done.statusCode, done.body).toBe(200);
    expect(done.json<RemovalResult>().handedOver).toEqual([]);
  });
});

describe('other states of the company', () => {
  it('hands over for a company that is already suspended', async () => {
    const leaving = await contractorWithAttendance(2);
    await run(`update participants set status = 'suspended' where id = $1`, [
      leaving.participantId,
    ]);

    const done = await remove(host.browser, leaving.participantId, {
      reason: 'Left.',
      handOverTo: MAIN,
    });

    expect(done.statusCode, done.body).toBe(200);
    expect(done.json<RemovalResult>().handedOver).toEqual([
      { recordType: 'attendance_event', records: 2 },
    ]);
  });

  it('moves nothing while another appointment of the company stays', async () => {
    const leaving = await contractorWithAttendance(1);
    await run(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, 'enabling_contractor', 'active')`,
      [TENANT_A, PROJECT_A1, leaving.organisationId],
    );

    const preview = await host.browser.request('GET', removalUrl(leaving.participantId));
    expect(preview.json<RemovalPreview>().records).toEqual([]);
    const done = await remove(host.browser, leaving.participantId, {
      reason: 'One role ended.',
      handOverTo: MAIN,
    });

    expect(done.statusCode, done.body).toBe(200);
    expect(done.json<RemovalResult>().handedOver).toEqual([]);
    const events = await storedEvents(fixture, leaving.gate.id);
    expect(events[0]?.grants).toEqual([`${leaving.organisationId}:originator`]);
  });

  it('names a contract role that blocks, and leaves the company and its records as they were', async () => {
    const leaving = await contractorWithAttendance(1);
    // Another developer's contract: the host is not its employer, so cannot end the role.
    const employer = await seated('developer', 'developer_representative');
    const contractId = randomUUID();
    await fixture.database.withScope(
      {
        tenantId: TENANT_A,
        projectId: PROJECT_A1,
        partyOrgId: employer.organisationId,
        participantId: employer.participantId,
      },
      async (tx) => {
        await insertHeader(tx, contractId, { kind: 'main' });
        await addParty(tx, contractId, employer.participantId, 'employer');
        await addParty(tx, contractId, leaving.participantId, 'contractor');
      },
    );

    const preview = await host.browser.request('GET', removalUrl(leaving.participantId));
    expect(preview.json<RemovalPreview>().blockers).toEqual(['CONTRACT_ROLE']);
    const tried = await remove(host.browser, leaving.participantId, {
      reason: 'Left.',
      handOverTo: MAIN,
    });

    expect(tried.statusCode, tried.body).toBe(422);
    expect(tried.json()).toMatchObject({ code: 'APPOINTMENT_HAS_FOREIGN_CONTRACT_ROLES' });
    const events = await storedEvents(fixture, leaving.gate.id);
    expect(events[0]?.grants).toEqual([`${leaving.organisationId}:originator`]);
    const still = await leaving.browser.request(
      'GET',
      `/api/v1/projects/${PROJECT_A1}/attendance/events`,
    );
    expect(still.statusCode).toBe(200);
  });
});

describe('who may remove', () => {
  it('refuses a contractor, and a consultant that does not host, without changing anything', async () => {
    const leaving = await contractorWithAttendance(1);
    const contractor = await seated('main_contractor', 'project_manager');
    const consultant = await seated('lead_consultant', 'lead_consultant_design_manager');

    for (const person of [contractor, leaving, consultant]) {
      const preview = await person.browser.request('GET', removalUrl(leaving.participantId));
      expect(preview.statusCode, preview.body).toBe(403);
      const tried = await remove(person.browser, leaving.participantId, {
        reason: 'No.',
        handOverTo: MAIN,
      });
      expect(tried.statusCode, tried.body).toBe(403);
    }
    const events = await storedEvents(fixture, leaving.gate.id);
    expect(events[0]?.grants).toEqual([`${leaving.organisationId}:originator`]);
  });

  it('cannot remove the host, and answers 404 for an appointment of nowhere', async () => {
    const own = await remove(host.browser, host.participantId, { reason: 'No.' });
    expect(own.statusCode, own.body).toBe(409);
    const unknown = await remove(host.browser, randomUUID(), { reason: 'No.' });
    expect(unknown.statusCode, unknown.body).toBe(404);
  });
});
