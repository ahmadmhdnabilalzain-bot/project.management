/**
 * A blocker still open after the date it was needed by (design `blocker-register.md` sections 7
 * and 8): the hourly job says so once, and each side hears it. Real application, sessions, tables
 * and the timer login; only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lateBlockersRun, listLateAs } from '../src/modules/blockers/blocker.late.job.js';
import type { ListLate } from '../src/modules/blockers/blocker.late.repository.js';
import { notificationSources } from '../src/modules/notification-sources.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import type { Database } from '../src/platform/database/database.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { switchesWithOff } from './support/module-switches.js';
import { type Person, seatsOn } from './support/seats.js';
import { startWorkflowPostgres } from './support/workflow-postgres.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const LOCATION = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}/blockers`;

let fixture: Awaited<ReturnType<typeof startWorkflowPostgres>>;
let app: StartedAuthApp;
let database: Database;
let raiser: Person;
let holder: Person;
let outsider: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);
const daysOn = (days: number): string => addDays(dubaiDateOf(new Date()), days);

beforeAll(async () => {
  fixture = await startWorkflowPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const people = seatsOn(run, TENANT);
  raiser = await people.seat(PROJECT);
  holder = await people.seat(PROJECT);
  outsider = await people.seat(PROJECT);
  await run(
    `update participants set party_type = 'enabling_contractor' where id = any($1::uuid[])`,
    [[holder.participantId, outsider.participantId]],
  );
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, raiser.userId],
  );
  database = fixture.createAppDatabase(4);
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const signedIn = async (person: Person): Promise<Browser> => {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
};

const post = (browser: Browser, url: string, payload: object, ifMatch?: string) =>
  browser.request(
    'POST',
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
    },
    undefined,
    payload,
  );

async function raised(neededBy: string): Promise<string> {
  const response = await post(await signedIn(raiser), BASE, {
    clientId: randomUUID(),
    blockedOrgId: raiser.organisationId,
    blockingOrgId: holder.organisationId,
    reasonCategory: 'preceding_work',
    titleEn: 'Ceiling not ready',
    locationId: LOCATION,
    neededBy,
    impactLevel: 'high',
    source: { kind: 'manual' },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ blockerId: string }>().blockerId;
}

/** The job as the worker runs it, on a day this many days from today. */
const jobOn = async (days: number, batch?: number, listLate?: ListLate) => {
  const logger = recordingLogger();
  const summary = await lateBlockersRun({
    logger,
    database,
    outbox: new Outbox(),
    clock: { now: () => new Date(Date.now() + days * 86_400_000) },
    listLate: listLate ?? listLateAs(fixture.timerPool),
    ...(batch === undefined ? {} : { batch }),
  })({ signal: new AbortController().signal, state: {} as never });
  expect(summary['failed'], logger.lines.join('\n')).toBe(0);
  return summary['marked'];
};

const lateEventsOf = async (blockerId: string): Promise<number> => {
  const { rows } = await run(
    `select count(*)::int as n from outbox_event
      where event_type = 'blocker.late.v1' and payload->>'blocker_id' = $1`,
    [blockerId],
  );
  return (rows[0] as { n: number }).n;
};

interface OutboxRow {
  readonly id: string;
  readonly event_type: string;
  readonly aggregate_type: string;
  readonly aggregate_id: string;
  readonly payload: Record<string, unknown>;
  readonly actor: { readonly type: 'system'; readonly id: null };
}

async function deliverNotices(): Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const logger = recordingLogger();
  const consumer = notificationPlanner({
    ...notificationSources(switchesWithOff(), database, logger),
    logger,
  });
  const { rows } = await run(
    `select id, event_type, aggregate_type, aggregate_id, payload,
        jsonb_build_object('type', actor_type, 'id', actor_id) as actor
       from outbox_event where event_type = 'blocker.late.v1' order by seq`,
  );
  for (const event of rows as OutboxRow[]) {
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: event.event_type,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: event.actor,
    });
    await runConsumerDelivery(
      { database, keys: keys.verifyOnly(), clock: { now: () => new Date() }, logger },
      consumer,
      envelope,
    );
  }
}

const noticesFor = async (person: Person, blockerId: string): Promise<string[]> => {
  const { rows } = await run(
    `select type_key from notification where recipient_user_id = $1 and record_id = $2
      order by type_key`,
    [person.userId, blockerId],
  );
  return (rows as { type_key: string }[]).map((row) => row.type_key);
};

describe('a blocker past the date it was needed by', () => {
  it('is marked once, from the day after, and each side hears of it', async () => {
    const id = await raised(daysOn(2));

    await jobOn(2);
    expect(await lateEventsOf(id)).toBe(0);

    await jobOn(3);
    await jobOn(4);
    expect(await lateEventsOf(id)).toBe(1);

    await deliverNotices();
    expect(await noticesFor(holder, id)).toEqual(['platform.blocker_late']);
    expect(await noticesFor(raiser, id)).toEqual(['platform.blocker_late_waiting']);
    expect(await noticesFor(outsider, id)).toEqual([]);
  });

  it('is not marked once the blocking side has cleared it', async () => {
    const id = await raised(daysOn(2));
    const cleared = await post(await signedIn(holder), `${BASE}/${id}/resolve`, {}, '"1"');
    expect(cleared.statusCode, cleared.body).toBe(200);

    await jobOn(3);

    expect(await lateEventsOf(id)).toBe(0);
  });

  const clear = async (id: string) => {
    const response = await post(await signedIn(holder), `${BASE}/${id}/resolve`, {}, '"1"');
    expect(response.statusCode, response.body).toBe(200);
  };

  it('is not reported when it was cleared, or not yet late, after it was listed', async () => {
    const cleared = await raised(daysOn(2));
    const notYet = await raised(daysOn(9));
    await clear(cleared);
    const stale: ListLate = () =>
      Promise.resolve(
        [cleared, notYet].map((id) => ({ id, tenant_id: TENANT, project_id: PROJECT })),
      );

    expect(await jobOn(3, undefined, stale)).toBe(0);
  });

  it('tells nobody when it was cleared before the notice left', async () => {
    const id = await raised(daysOn(2));
    await jobOn(3);
    await clear(id);

    await deliverNotices();

    expect(await noticesFor(holder, id)).toEqual([]);
    expect(await noticesFor(raiser, id)).toEqual([]);
  });

  it('is reached even when many others come before it', async () => {
    const ids = [await raised(daysOn(5)), await raised(daysOn(5)), await raised(daysOn(6))];

    await jobOn(8, 2);

    expect(await Promise.all(ids.map(lateEventsOf))).toEqual([1, 1, 1]);
    expect(await jobOn(8, 2)).toBe(0);
  });

  it('is listed by the timer login without its words, and it writes nothing', async () => {
    await expect(fixture.timerPool.query('select title_en from blockers')).rejects.toThrow(
      /permission denied/,
    );
    await expect(fixture.timerPool.query('select blocking_org_id from blockers')).rejects.toThrow(
      /permission denied/,
    );
    await expect(fixture.timerPool.query('delete from blocker_late_notices')).rejects.toThrow(
      /permission denied/,
    );
  });
});
