import { randomUUID } from 'node:crypto';
import { inductionStatusChangedV1 } from '@pm/contracts';
import { afterAll, beforeAll, expect } from 'vitest';
import { inductionStateConsumer } from '../../src/modules/hse-training/induction-state.consumer.js';
import { inductionStandings } from '../../src/modules/hse-training/induction.read-port.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../../src/platform/grants/record-grant.service.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { onRoster, startAttendanceScene } from './attendance-events-scene.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { PROJECT_A1, TENANT_A, type ProjectStructureFixture } from './project-structure-fixture.js';
import { seatsOn, type Person } from './seats.js';

/** The parties of the training tests, each with a signed-in session, and what they all call. */
export const [OK, CREATED, FORBIDDEN, NOT_FOUND, CONFLICT, INVALID] = [
  200, 201, 403, 404, 409, 422,
];
export const HELD = '2026-01-05';
export const VALID_DAYS = 365;
export const VALID_UNTIL = '2027-01-05';

export let fixture: ProjectStructureFixture;
let app: StartedAuthApp;

export type Seat = Person & { browser: Browser };
export const browserFor = async (person: Person): Promise<Seat> => {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { ...person, browser };
};
export const people = () => seatsOn((text, values) => fixture.adminExec(text, values), TENANT_A);

export let officer: Seat;
export let foreman: Seat;
export let rival: Seat;
export let consultant: Seat;
export let developer: Seat;
export const ownWorkers = [randomUUID(), randomUUID(), randomUUID()];
export const rivalWorker = randomUUID();

export const url = (path: string) => `/api/v1/projects/${PROJECT_A1}${path}`;
export const post = (who: Seat, path: string, body: object = {}) =>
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
export const get = (who: Seat, path: string) => who.browser.request('GET', url(path));

export const planTalk = async (who: Seat, presenterUserId?: string) => {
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
export const planInduction = async (who: Seat) => {
  const response = await post(who, '/induction-sessions', {
    language: 'ar',
    heldOn: HELD,
    contentVersion: 1,
    validForDays: VALID_DAYS,
  });
  expect(response.statusCode, response.body).toBe(CREATED);
  return response.json<{ id: string }>();
};
export const listed = async <T>(who: Seat, path: string): Promise<T[]> => {
  const response = await get(who, path);
  expect(response.statusCode, response.body).toBe(OK);
  return response.json<{ data: T[] }>().data;
};
export interface Counted {
  readonly id: string;
  readonly peopleCount: number | null;
}

/** Delivers the induction events to the consumer, as relay and worker would. */
export async function deliver(): Promise<void> {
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

export const standings = (who: Seat, workerIds: string[], at = '2026-06-01T08:00:00Z') =>
  fixture.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: who.organisationId },
    (tx) => inductionStandings(tx, PROJECT_A1, workerIds, new Date(at)),
  );

export function useTrainingScene(): void {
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
}
