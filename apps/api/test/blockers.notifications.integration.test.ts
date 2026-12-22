import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { blockerRaisedNotification } from '../src/modules/blockers/blocker.notifications.js';
import { describeBlockers } from '../src/modules/blockers/blocker.describe.js';
import { createNotificationTypeRegistry } from '../src/modules/platform/notifications/domain/notification-type.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import { createRecordDescribers } from '../src/modules/platform/notifications/domain/record-describers.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventMetrics } from '../src/platform/events/observability/ports.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
} from './support/blocker-fixture.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';
import { switchesWithOff } from './support/module-switches.js';

/** A raised blocker is told to the people of the blocking side who may clear it. */
let f: BlockerFixture;
let main: Company;

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
});

afterAll(async () => {
  await f.db.postgres.stop();
});

/** A user with an account at the company, seated on the project with one role. */
async function person(company: Company, roleKey: string, conditions: object = {}) {
  const userId = randomUUID();
  const sql = (text: string, values: unknown[]) => f.db.adminExec(text, values);
  await sql(`insert into users (id, tenant_id, display_name) values ($1, $2, 'P')`, [
    userId,
    TENANT_A,
  ]);
  await sql(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
    TENANT_A,
    userId,
    company.orgId,
  ]);
  const { rows } = await f.db.postgres.adminPool.query<{ id: string }>(
    `insert into project_members (tenant_id, project_id, user_id, participant_id)
     select $1, $2, $3, id from participants where project_id = $2 and organisation_id = $4
     returning id`,
    [TENANT_A, PROJECT_A1, userId, company.orgId],
  );
  await sql(
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     values ($1, $2, $3, $4)`,
    [TENANT_A, rows[0]?.id, roleKey, JSON.stringify(conditions)],
  );
  return userId;
}

async function raise(blocking: Company): Promise<string> {
  const { blockerId } = await f.as(main, (tx, viewer) =>
    f.service.raise(tx, viewer, f.raiseInput(main, blocking)),
  );
  return blockerId;
}

/** Delivers the event the raise wrote, as the worker would. */
async function deliver(blockerId: string): Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const { rows } = await f.db.postgres.adminPool.query<{
    id: string;
    event_type: string;
    payload: Record<string, unknown>;
  }>(
    `select id, event_type, payload from outbox_event
     where aggregate_id = $1 and event_type = 'blocker.raised.v1'`,
    [blockerId],
  );
  const event = rows[0];
  if (event === undefined) throw new Error('no event');
  const logger = recordingLogger();
  const consumer = notificationPlanner({
    types: createNotificationTypeRegistry([blockerRaisedNotification]),
    describers: createRecordDescribers(['blocker'], [['blocker', describeBlockers(f.db.database)]]),
    switches: switchesWithOff(),
    logger,
    metrics: new InMemoryEventMetrics(),
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId: event.id,
    eventType: event.event_type,
    tenantId: TENANT_A,
    projectId: PROJECT_A1,
    aggregateType: 'blocker',
    payload: event.payload,
  });
  await runConsumerDelivery(
    {
      database: f.db.database,
      keys: keys.verifyOnly(),
      clock: { now: () => new Date() },
      logger,
    },
    consumer,
    envelope,
  );
}

const told = async (blockerId: string) =>
  (
    await f.db.postgres.adminPool.query<{ recipient_user_id: string }>(
      'select recipient_user_id from notification where record_id = $1',
      [blockerId],
    )
  ).rows
    .map((row) => row.recipient_user_id)
    .sort();

describe('who hears of a raised blocker', () => {
  it('tells the blocking company roles that may clear it, and nobody else', async () => {
    const blocking = await f.company('enabling_contractor');
    const lead = await person(blocking, 'project_manager');
    // Reads and does not clear.
    await person(blocking, 'quantity_surveyor');
    await person(main, 'project_manager');

    const blockerId = await raise(blocking);
    await deliver(blockerId);

    expect(await told(blockerId)).toEqual([lead]);
  });

  it('tells the organisation that acts for a record-only company', async () => {
    const supplier = await f.company('supplier');
    const manager = await person(main, 'project_manager');

    const blockerId = await raise(supplier);
    await deliver(blockerId);

    expect(await told(blockerId)).toContain(manager);
  });

  it('tells nobody at a company with no seated person', async () => {
    const empty = await f.company('enabling_contractor');

    const blockerId = await raise(empty);
    await deliver(blockerId);

    expect(await told(blockerId)).toEqual([]);
  });
});

describe('what a reader is shown', () => {
  it('describes the blocker only to someone whose own seat shows it', async () => {
    const blocking = await f.company('enabling_contractor');
    const bystander = await f.company('commissioning_agent');
    const lead = await person(blocking, 'project_manager');
    const other = await person(bystander, 'project_manager');
    const blockerId = await raise(blocking);
    const describe = describeBlockers(f.db.database);
    const ask = async (userId: string, organisationId: string) =>
      (
        await describe({ tenantId: TENANT_A, userId, organisationId, locale: 'en' }, [
          { type: 'blocker', id: blockerId },
        ])
      ).get(blockerId);

    expect(await ask(lead, blocking.orgId)).toMatchObject({
      typeLabel: 'Blocker',
      status: 'open',
      deepLink: `/projects/${PROJECT_A1}/blockers/${blockerId}`,
    });
    expect(await ask(other, bystander.orgId)).toBeUndefined();
  });
});
