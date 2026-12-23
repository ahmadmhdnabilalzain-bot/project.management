import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockerChangeNotifications,
  blockerRaisedNotification,
} from '../src/modules/blockers/blocker.notifications.js';
import { describeBlockers } from '../src/modules/blockers/blocker.describe.js';
import { createNotificationTypeRegistry } from '../src/modules/platform/notifications/domain/notification-type.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import { NotificationFeed } from '../src/modules/platform/notifications/feed/notification-feed.js';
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
import { seatPerson } from './support/blocker-people.js';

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

const person = (company: Company, roleKey: string) => seatPerson(f, company, [{ roleKey }]);

async function raise(blocking: Company): Promise<string> {
  const { blockerId } = await f.as(main, (tx, viewer) =>
    f.service.raise(tx, viewer, f.raiseInput(main, blocking)),
  );
  return blockerId;
}

/** Delivers an event of the blocker (the last one, or that of a version), as the worker would. */
async function deliver(blockerId: string, version?: number): Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const { rows } = await f.db.postgres.adminPool.query<{
    id: string;
    event_type: string;
    payload: Record<string, unknown>;
    actor: { type: 'user'; id: string };
  }>(
    `select id, event_type, payload, jsonb_build_object('type', actor_type, 'id', actor_id) as actor
       from outbox_event
      where aggregate_id = $1 and ($2::int is null or aggregate_version = $2::int)
      order by aggregate_version desc limit 1`,
    [blockerId, version ?? null],
  );
  const event = rows[0];
  if (event === undefined) throw new Error('no event');
  const logger = recordingLogger();
  const consumer = notificationPlanner({
    types: createNotificationTypeRegistry([
      blockerRaisedNotification(logger),
      ...blockerChangeNotifications(logger),
    ]),
    describers: createRecordDescribers(
      ['blocker'],
      [['blocker', describeBlockers(f.db.database, logger)]],
    ),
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
    actor: event.actor,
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

  it('shows the delivered notice in the feed and counts it as unread', async () => {
    const blocking = await f.company('enabling_contractor');
    const lead = await person(blocking, 'project_manager');
    const blockerId = await raise(blocking);
    await deliver(blockerId);
    const logger = recordingLogger();
    const feed = new NotificationFeed({
      database: f.db.database,
      types: createNotificationTypeRegistry([blockerRaisedNotification(logger)]),
      describers: new Map([['blocker', describeBlockers(f.db.database, logger)]]),
      switches: switchesWithOff(),
      logger,
    });
    const viewer = await feed.viewerFor({
      tenantId: TENANT_A,
      userId: lead,
      orgId: blocking.orgId,
    });

    const page = await feed.list(viewer, { limit: 10 });

    expect(page.items.map((item) => item.record.id)).toEqual([blockerId]);
    expect(await feed.unreadCount(viewer)).toEqual({ count: 1, capped: false });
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

const heard = async (blockerId: string, typeKey: string) =>
  (
    await f.db.postgres.adminPool.query<{ recipient_user_id: string }>(
      'select recipient_user_id from notification where record_id = $1 and type_key = $2',
      [blockerId, typeKey],
    )
  ).rows.map((row) => row.recipient_user_id);

describe('who hears of a changed blocker', () => {
  it('tells the blocked side of a new date and a hand-over, and the new holder', async () => {
    const [first, second, stopped] = [
      await f.company('enabling_contractor'),
      await f.company('enabling_contractor'),
      await f.company('enabling_contractor'),
    ];
    const [was, now, waiting] = [
      await person(first, 'project_manager'),
      await person(second, 'project_manager'),
      await person(stopped, 'project_manager'),
    ];
    const { blockerId } = await f.as(stopped, (tx, viewer) =>
      f.service.raise(tx, viewer, f.raiseInput(stopped, first)),
    );

    await f.as(first, (tx, viewer) =>
      f.lifecycle.apply(tx, viewer, 'redate', {
        blockerId,
        expectedRowVersion: 1,
        expectedClearDate: '2027-01-05',
      }),
    );
    await deliver(blockerId);
    expect(await heard(blockerId, 'platform.blocker_redated')).toEqual([waiting]);

    await f.as(main, (tx, viewer) =>
      f.lifecycle.apply(tx, viewer, 'reassign', {
        blockerId,
        expectedRowVersion: 2,
        blockingOrgId: second.orgId,
        reason: 'Theirs',
      }),
    );
    await deliver(blockerId);
    expect(await heard(blockerId, 'platform.blocker_assigned')).toEqual([now]);
    expect(await heard(blockerId, 'platform.blocker_reassigned')).toEqual([waiting]);
    expect(await told(blockerId)).not.toContain(was);
  });

  it('tells the blocking company of a withdrawal', async () => {
    const blocking = await f.company('enabling_contractor');
    const lead = await person(blocking, 'project_manager');
    const blockerId = await raise(blocking);

    await f.as(main, (tx, viewer) =>
      f.lifecycle.apply(tx, viewer, 'cancel', {
        blockerId,
        expectedRowVersion: 1,
        reason: 'Error',
      }),
    );
    await deliver(blockerId);

    expect(await heard(blockerId, 'platform.blocker_cancelled')).toEqual([lead]);
  });
});

const handOver = (blockerId: string, to: Company, expectedRowVersion: number, by = main) =>
  f.as(by, (tx, viewer) =>
    f.lifecycle.apply(tx, viewer, 'reassign', {
      blockerId,
      expectedRowVersion,
      blockingOrgId: to.orgId,
      reason: 'Theirs',
    }),
  );

describe('the edges of a change', () => {
  it('drops the proxy when a record-only holder hands on to a company with a login', async () => {
    const supplier = await f.company('supplier');
    const next = await f.company('enabling_contractor');
    const lead = await person(next, 'project_manager');
    const blockerId = await raise(supplier);

    const moved = await handOver(blockerId, next, 1);
    await deliver(blockerId);

    expect(moved.proxyOrgId).toBeNull();
    expect(await heard(blockerId, 'platform.blocker_assigned')).toEqual([lead]);
  });

  it('does not tell the person who made the change, though they are in the audience', async () => {
    const contractor = await f.company('main_contractor');
    const stopped = await f.company('enabling_contractor');
    const [first, second] = [
      await f.company('enabling_contractor'),
      await f.company('enabling_contractor'),
    ];
    await seatPerson(f, contractor, [{ roleKey: 'project_manager' }], {
      userId: contractor.userId,
    });
    const colleague = await person(contractor, 'project_manager');
    const { blockerId } = await f.as(contractor, (tx, viewer) =>
      f.service.raise(tx, viewer, f.raiseInput(stopped, first)),
    );

    await handOver(blockerId, second, 1, contractor);
    await deliver(blockerId);

    expect(await heard(blockerId, 'platform.blocker_reassigned')).toEqual([colleague]);
  });

  it('tells nobody of a hand-over or a date that a later hand-over replaced', async () => {
    const [first, second, third, stopped] = [
      await f.company('enabling_contractor'),
      await f.company('enabling_contractor'),
      await f.company('enabling_contractor'),
      await f.company('enabling_contractor'),
    ];
    await person(second, 'project_manager');
    await person(third, 'project_manager');
    await person(stopped, 'project_manager');
    const { blockerId } = await f.as(stopped, (tx, viewer) =>
      f.service.raise(tx, viewer, f.raiseInput(stopped, first)),
    );
    await f.as(first, (tx, viewer) =>
      f.lifecycle.apply(tx, viewer, 'redate', {
        blockerId,
        expectedRowVersion: 1,
        expectedClearDate: '2027-01-05',
      }),
    );
    await handOver(blockerId, second, 2);
    await handOver(blockerId, third, 3);

    await deliver(blockerId, 2);
    await deliver(blockerId, 3);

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
    const describe = describeBlockers(f.db.database, recordingLogger());
    const ask = async (userId: string, organisationId: string) =>
      (
        await describe({ tenantId: TENANT_A, userId, organisationId, locale: 'en' }, [
          { type: 'blocker', id: blockerId, projectId: PROJECT_A1 },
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
