/** ADR-0015 D4 "Grouping": within 5 minutes, optional notices on one record read as one. */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createNotificationTypeRegistry } from '../src/modules/platform/notifications/domain/notification-type.js';
import { NotificationFeed } from '../src/modules/platform/notifications/feed/notification-feed.js';
import type { NotificationViewer } from '../src/modules/platform/notifications/ports.js';
import { workflowStepAssigned } from '../src/modules/platform/notifications/types/workflow-step-assigned.js';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import { organisations, tenants, users } from '../src/platform/database/schema/index.js';
import { recordingLogger } from './events/support.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { switchesWithOff } from './support/module-switches.js';

const TENANT = randomUUID();
const ORG = randomUUID();
const USER = randomUUID();

const viewer: NotificationViewer = {
  tenantId: TENANT,
  userId: USER,
  organisationId: ORG,
  locale: 'en',
};

let postgres: PostgresFixture;
let database: Database;

const feed = () =>
  new NotificationFeed({
    database,
    types: createNotificationTypeRegistry([workflowStepAssigned]),
    describers: new Map([
      [
        'submittal',
        (_viewer, refs) =>
          Promise.resolve(
            new Map(
              refs.map((ref) => [
                ref.id,
                {
                  typeLabel: 'Submittal',
                  reference: 'R-1',
                  projectName: 'A1',
                  title: 'Title',
                  status: 'open',
                  dueDate: null,
                  deepLink: `/submittal/${ref.id}`,
                },
              ]),
            ),
          ),
      ],
    ]),
    switches: switchesWithOff(),
    logger: recordingLogger(),
  });

interface Seeded {
  readonly record?: string;
  /** Minutes after the first notice of a test. */
  readonly at: number;
  readonly type?: string;
  readonly class?: string;
  readonly urgency?: string;
}

/** One row as the planner writes it; the class is the row's own, which is what grouping reads. */
async function notice(
  record: string,
  {
    at,
    type = 'workflow.step_assigned',
    class: noticeClass = 'activity',
    urgency = 'normal',
  }: Seeded,
): Promise<string> {
  const { rows } = await postgres.adminPool.query<{ id: string }>(
    `insert into notification (tenant_id, owner_org_id, recipient_user_id, event_id, type_key,
       class, urgency, record_type, record_id, params, reasons, group_key, created_at)
     values ($1, $2, $3, gen_random_uuid(), $4, $5, $6, 'submittal', $7::uuid, '{}',
       '{recipient}', 'submittal:' || $7::text,
       timestamptz '2027-01-01 08:00:00+00' + make_interval(mins => $8)) returning id`,
    [TENANT, ORG, USER, type, noticeClass, urgency, record, at],
  );
  return rows[0]?.id ?? '';
}

const listed = async (limit = 50, before?: number) =>
  feed().list(viewer, { limit, ...(before === undefined ? {} : { before }) });
const ids = async () => (await listed()).items.map((item) => item.id);
const unread = async () => (await feed().unreadCount(viewer)).count;

beforeAll(async () => {
  postgres = await startPostgres();
  const admin = drizzle(postgres.adminPool);
  await admin.insert(tenants).values({ id: TENANT, name: 'Tenant' });
  await admin.insert(organisations).values({
    id: ORG,
    tenantId: TENANT,
    legalNameEn: 'Org',
    partyTypes: ['developer'],
  });
  await admin.insert(users).values({ id: USER, tenantId: TENANT, displayName: 'Reader' });
  database = new Database(
    createPool(
      {
        url: postgres.urlFor('pm_app'),
        poolMax: 3,
        connectTimeoutMs: 5_000,
        statementTimeoutMs: 10_000,
      },
      (error) => {
        throw error;
      },
    ),
    10_000,
  );
}, 120_000);
afterAll(async () => {
  await database.onApplicationShutdown();
  await postgres.stop();
});
beforeEach(async () => {
  await postgres.adminPool.query('delete from notification');
});

describe('notices on one record within 5 minutes', () => {
  it('read as one: the newest, counted once', async () => {
    const record = randomUUID();
    await notice(record, { at: 0 });
    await notice(record, { at: 2 });
    const newest = await notice(record, { at: 4 });

    expect(await ids()).toEqual([newest]);
    expect(await unread()).toBe(1);
  });

  it('stay one while each follows the last within the window', async () => {
    const record = randomUUID();
    await notice(record, { at: 0 });
    await notice(record, { at: 4 });
    const newest = await notice(record, { at: 8 });

    expect(await ids()).toEqual([newest]);
  });

  it('are two after a quiet spell of more than 5 minutes', async () => {
    const record = randomUUID();
    const first = await notice(record, { at: 0 });
    const second = await notice(record, { at: 6 });

    expect(await ids()).toEqual([second, first]);
    expect(await unread()).toBe(2);
  });

  it('are never merged across records or types', async () => {
    const record = randomUUID();
    const other = await notice(randomUUID(), { at: 0 });
    const own = await notice(record, { at: 0 });
    // The newer one's type is not registered, so it is not listed; it must not swallow anything.
    await notice(record, { at: 1, type: 'workflow.step_other' });

    expect(await ids()).toEqual([own, other]);
  });

  it.each([
    ['a mandatory class', { class: 'assignment' }],
    ['an urgent notice', { urgency: 'urgent' }],
  ])('are never merged for %s', async (_name, kind) => {
    const record = randomUUID();
    const first = await notice(record, { at: 0, ...kind });
    const second = await notice(record, { at: 1, ...kind });

    expect(await ids()).toEqual([second, first]);
  });

  it('are read together, and an older run stays unread', async () => {
    const record = randomUUID();
    const old = await notice(record, { at: 0 });
    await notice(record, { at: 20 });
    const newest = await notice(record, { at: 22 });

    expect(await feed().markRead(viewer, newest)).toBe(true);

    expect(await unread()).toBe(1);
    const { rows } = await postgres.adminPool.query<{ id: string }>(
      'select id from notification where read_at is null',
    );
    expect(rows).toEqual([{ id: old }]);
  });

  it('leave a newer one unread when a screen marks the one it had', async () => {
    const record = randomUUID();
    const shown = await notice(record, { at: 0 });
    await notice(record, { at: 1 });

    await feed().markRead(viewer, shown);

    expect(await unread()).toBe(1);
  });

  it('do not appear again on a later page', async () => {
    const record = randomUUID();
    await notice(record, { at: 0 });
    const others = await notice(randomUUID(), { at: 1 });
    const newest = await notice(record, { at: 2 });

    const first = await listed(1);
    const second = await listed(1, first.nextBefore ?? undefined);

    expect([...first.items, ...second.items].map((item) => item.id)).toEqual([newest, others]);
    expect(second.nextBefore).toBeNull();
  });
});
