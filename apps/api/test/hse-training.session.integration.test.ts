import { randomUUID } from 'node:crypto';
import { inductionStatusChangedV1 } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inductionStateConsumer } from '../src/modules/hse-training/induction-state.consumer.js';
import { personInductionStates } from '../src/modules/hse-training/training.schema.js';
import { inductionStandings } from '../src/modules/hse-training/induction.read-port.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import { onRoster, startAttendanceScene } from './support/attendance-events-scene.js';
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
import { seatsOn, type Person } from './support/seats.js';

/** Toolbox talks and inductions, as each party through its signed-in session. */
const [OK, CREATED, FORBIDDEN, NOT_FOUND, CONFLICT, INVALID] = [200, 201, 403, 404, 409, 422];
const HELD = '2026-01-05';
const VALID_DAYS = 365;
const VALID_UNTIL = '2027-01-05';

let fixture: ProjectStructureFixture;
let app: StartedAuthApp;

type Seat = Person & { browser: Browser };
const browserFor = async (person: Person): Promise<Seat> => {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { ...person, browser };
};
const people = () => seatsOn((text, values) => fixture.adminExec(text, values), TENANT_A);

let officer: Seat;
let foreman: Seat;
let rival: Seat;
let consultant: Seat;
let developer: Seat;
const ownWorkers = [randomUUID(), randomUUID()];
const rivalWorker = randomUUID();

const url = (path: string) => `/api/v1/projects/${PROJECT_A1}${path}`;
const post = (who: Seat, path: string, body: object = {}) =>
  who.browser.request(
    'POST',
    url(path),
    {
      'x-pm-csrf': '1',
      origin: 'https://app.example.test',
      'idempotency-key': `"${randomUUID()}"`,
    },
    undefined,
    body,
  );
const get = (who: Seat, path: string) => who.browser.request('GET', url(path));

const planTalk = async (who: Seat, presenterUserId?: string) => {
  const topic = await post(who, '/tbt-topics', {
    title: `Working at height ${randomUUID()}`,
    language: 'en',
    contentVersion: 1,
  });
  expect(topic.statusCode, topic.body).toBe(CREATED);
  const talk = await post(who, '/tbt-sessions', {
    topicId: topic.json<{ id: string }>().id,
    language: 'en',
    heldOn: HELD,
    ...(presenterUserId === undefined ? {} : { presenterUserId }),
  });
  expect(talk.statusCode, talk.body).toBe(CREATED);
  return talk.json<{ id: string; ref: string }>();
};
const planInduction = async (who: Seat) => {
  const response = await post(who, '/induction-sessions', {
    language: 'ar',
    heldOn: HELD,
    contentVersion: 1,
    validForDays: VALID_DAYS,
  });
  expect(response.statusCode, response.body).toBe(CREATED);
  return response.json<{ id: string }>();
};
const listed = async <T>(who: Seat, path: string): Promise<T[]> => {
  const response = await get(who, path);
  expect(response.statusCode, response.body).toBe(OK);
  return response.json<{ data: T[] }>().data;
};
interface Counted {
  readonly id: string;
  readonly peopleCount: number | null;
}

/** Delivers the induction events to the consumer, as relay and worker would. */
async function deliver(): Promise<void> {
  const consumer = inductionStateConsumer({
    database: fixture.database,
    grants: new RecordGrantService(new AuditWriter()),
  });
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const { rows } = await fixture.postgres.adminPool.query<{
    id: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
    actor_id: string;
  }>(
    `select id, aggregate_id, payload, actor_id from outbox_event where event_type = $1 order by seq`,
    [inductionStatusChangedV1.type],
  );
  for (const event of rows) {
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: inductionStatusChangedV1.type,
      tenantId: TENANT_A,
      projectId: PROJECT_A1,
      aggregateType: inductionStatusChangedV1.aggregateType,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: { type: 'user', id: event.actor_id },
    });
    await runConsumerDelivery(
      {
        database: fixture.database,
        keys: keys.verifyOnly(),
        clock: { now: () => new Date() },
        logger: recordingLogger(),
      },
      consumer,
      envelope,
    );
  }
}

const standings = (who: Seat, workerIds: string[]) =>
  fixture.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: who.organisationId },
    (tx) => inductionStandings(tx, PROJECT_A1, workerIds, new Date('2026-06-01T08:00:00Z')),
  );

beforeAll(async () => {
  fixture = await startAttendanceScene();
  app = await startAuthApp({}, undefined, fixture.database);
  const seat = async (partyType: string, role: string) =>
    browserFor(await people().seat(PROJECT_A1, { partyType, role }));
  officer = await seat('main_contractor', 'hse_officer');
  foreman = await browserFor(await people().colleague(PROJECT_A1, officer, 'foreman'));
  rival = await seat('main_contractor', 'hse_officer');
  consultant = await seat('supervision_consultant', 'resident_engineer');
  developer = await seat('developer', 'developer_representative');
  // These roles are limited by location and discipline (A3, A4): these seats are limited by neither.
  await fixture.adminExec(
    `update project_member_roles set abac_conditions = '{"locations": "all", "disciplines": "all"}'
     where role_key in ('hse_officer', 'foreman', 'resident_engineer')`,
  );
  // Records are numbered after the project's code.
  await fixture.adminExec(`update projects set code = 'HSE1' where id = $1`, [PROJECT_A1]);
  const own = officer.organisationId;
  await Promise.all(ownWorkers.map((id) => onRoster(id, own, own, null)));
  await onRoster(rivalWorker, rival.organisationId, rival.organisationId, null);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.postgres.stop();
});

describe('toolbox talks', () => {
  it('records the holder’s own workers, and closes the talk once', async () => {
    const talk = await planTalk(officer, foreman.userId);
    expect(talk.ref).toMatch(/^TBT-/);
    const path = `/tbt-sessions/${talk.id}`;

    expect((await post(officer, `${path}/close`)).statusCode).toBe(INVALID);
    const recorded = await post(foreman, `${path}/attendance`, { workerIds: ownWorkers });
    expect(recorded.statusCode, recorded.body).toBe(OK);
    expect((await post(foreman, `${path}/attendance`, { workerIds: ownWorkers })).statusCode).toBe(
      CONFLICT,
    );
    expect((await post(officer, `${path}/close`)).statusCode).toBe(OK);
    expect(
      (await post(officer, `${path}/attendance`, { workerIds: [ownWorkers[0]] })).statusCode,
    ).toBe(CONFLICT);

    const rows = await listed<{ workerId: string }>(officer, `${path}/attendance`);
    expect(rows.map((row) => row.workerId).sort()).toEqual([...ownWorkers].sort());
  });

  it('refuses another company’s worker, a stranger as presenter and a foreman’s own plan', async () => {
    const talk = await planTalk(officer);
    const path = `/tbt-sessions/${talk.id}/attendance`;

    const foreign = await post(officer, path, { workerIds: [rivalWorker] });
    expect(foreign.statusCode, foreign.body).toBe(INVALID);
    expect(foreign.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    // The foreman records only the talk they present.
    expect((await post(foreman, path, { workerIds: ownWorkers })).statusCode).toBe(FORBIDDEN);
    const stranger = await post(officer, '/induction-sessions', {
      language: 'en',
      heldOn: HELD,
      contentVersion: 1,
      validForDays: VALID_DAYS,
      presenterUserId: rival.userId,
    });
    expect(stranger.statusCode).toBe(INVALID);

    // A colleague whose seat was removed is no presenter either.
    const gone = await people().colleague(PROJECT_A1, officer, 'foreman');
    await fixture.adminExec(`update project_members set deleted_at = now() where user_id = $1`, [
      gone.userId,
    ]);
    const removed = await post(officer, '/induction-sessions', {
      language: 'en',
      heldOn: HELD,
      contentVersion: 1,
      validForDays: VALID_DAYS,
      presenterUserId: gone.userId,
    });
    expect(removed.statusCode, removed.body).toBe(INVALID);
  });

  it('shows another company no row, and no count under five', async () => {
    const talk = await planTalk(officer);
    await post(officer, `/tbt-sessions/${talk.id}/attendance`, { workerIds: ownWorkers });
    const seen = async (who: Seat) =>
      (await listed<Counted>(who, '/tbt-sessions')).find((row) => row.id === talk.id)?.peopleCount;

    expect(await seen(officer)).toBe(ownWorkers.length);
    expect(await seen(consultant)).toBeNull();
    expect(await seen(rival)).toBeNull();
    const path = `/tbt-sessions/${talk.id}/attendance`;
    expect(await listed(rival, path)).toEqual([]);
    // The resident engineer sees that talks happened, and not who attended.
    expect((await get(consultant, path)).statusCode).toBe(FORBIDDEN);
    // The client side holds no talk permission at all, so the routes are not there for it.
    expect((await get(developer, path)).statusCode).toBe(NOT_FOUND);
    expect((await get(developer, '/tbt-sessions')).statusCode).toBe(NOT_FOUND);
    const other = await post(rival, `/tbt-sessions/${talk.id}/close`);
    expect([FORBIDDEN, NOT_FOUND]).toContain(other.statusCode);
  });
});

describe('inductions', () => {
  it('fills the state from the event, for the holder alone, in any order and twice', async () => {
    const [first, second] = [await planInduction(officer), await planInduction(officer)];
    const [passed, failed] = ownWorkers;
    const results = (id: string, rows: [string | undefined, string][]) =>
      post(officer, `/induction-sessions/${id}/results`, {
        results: rows.map(([workerId, result]) => ({ workerId, result })),
      });
    const one = await results(first.id, [
      [passed, 'passed'],
      [failed, 'failed'],
    ]);
    expect(one.statusCode, one.body).toBe(OK);
    // A later failed session does not take the pass away.
    expect((await results(second.id, [[passed, 'failed']])).statusCode).toBe(OK);

    expect(await standings(officer, ownWorkers)).toEqual(new Map());
    await deliver();
    await deliver();

    const held = await standings(officer, ownWorkers);
    expect(held.get(passed ?? '')).toEqual({ inducted: true, validUntil: VALID_UNTIL });
    expect(held.get(failed ?? '')).toEqual({ inducted: false, validUntil: null });
    expect(await standings(rival, ownWorkers)).toEqual(new Map());
    expect(await standings(consultant, ownWorkers)).toEqual(new Map());

    const rows = await listed(officer, `/induction-sessions/${first.id}/results`);
    expect(rows).toHaveLength(ownWorkers.length);
    expect(await listed(rival, `/induction-sessions/${first.id}/results`)).toEqual([]);
  });

  it('lets another contractor record its own, and nobody else read them', async () => {
    const session = await planInduction(rival);
    const recorded = await post(rival, `/induction-sessions/${session.id}/results`, {
      results: [{ workerId: rivalWorker, result: 'passed' }],
    });
    expect(recorded.statusCode, recorded.body).toBe(OK);
    await deliver();

    expect((await standings(rival, [rivalWorker])).get(rivalWorker)?.inducted).toBe(true);
    expect(await standings(officer, [rivalWorker])).toEqual(new Map());
    // A foreman attends and records talks; induction results are the safety staff's.
    const own = await planInduction(officer);
    const byForeman = await post(foreman, `/induction-sessions/${own.id}/results`, {
      results: [{ workerId: ownWorkers[0], result: 'passed' }],
    });
    expect(byForeman.statusCode).toBe(FORBIDDEN);
  });

  it('shows a worker’s record to nobody but the holder, even with a grant on it', async () => {
    const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
      `select id from person_induction_state where owner_org_id = $1 limit 1`,
      [officer.organisationId],
    );
    expect(rows).toHaveLength(1);
    const record = rows[0]?.id ?? '';
    const grants = new RecordGrantService(new AuditWriter());
    await fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: officer.organisationId },
      (tx) =>
        grants.grant(tx, officer, {
          recordType: 'person_induction_state',
          recordId: record,
          orgId: rival.organisationId,
          grantRole: 'reviewer',
        }),
    );

    const seen = await fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: rival.organisationId },
      (tx) =>
        tx
          .select({ id: personInductionStates.id })
          .from(personInductionStates)
          .where(eq(personInductionStates.id, record)),
    );
    expect(seen).toEqual([]);
  });
});
