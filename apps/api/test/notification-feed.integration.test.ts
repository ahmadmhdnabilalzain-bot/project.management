import { randomUUID } from 'node:crypto';
import { sql, type SQLWrapper } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createNotificationTypeRegistry,
  defineNotificationType,
} from '../src/modules/platform/notifications/domain/notification-type.js';
import { NotificationFeed } from '../src/modules/platform/notifications/feed/notification-feed.js';
import type {
  DescribeRecords,
  NotificationViewer,
} from '../src/modules/platform/notifications/ports.js';
import { workflowStepAssigned } from '../src/modules/platform/notifications/types/workflow-step-assigned.js';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import { organisations, tenants, users } from '../src/platform/database/schema/index.js';
import { recordingLogger } from './events/support.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';

/**
 * The read side (ADR-0015 D5, read time): what the reader may no longer open is neither listed
 * nor counted, whatever was true when the row was written.
 */
import { feedRows } from '../src/modules/platform/notifications/persistence/feed.repository.js';
import { switchesWithOff } from './support/module-switches.js';
const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG = 'a1111111-1111-4111-8111-111111111111';
const USER = 'a3333333-3333-4333-8333-333333333333';
const OTHER = 'a4444444-4444-4444-8444-444444444444';
const PROJECT = 'a5555555-5555-4555-8555-555555555555';

const viewer: NotificationViewer = {
  tenantId: TENANT,
  userId: USER,
  organisationId: ORG,
  locale: 'en',
};
const colleague: NotificationViewer = { ...viewer, userId: OTHER };

let postgres: PostgresFixture;
let database: Database;
let logger: ReturnType<typeof recordingLogger>;
let hidden: Set<string>;
let failing: Set<string>;
let describeCalls: number;

const port =
  (recordType: string): DescribeRecords =>
  (_viewer, refs) => {
    describeCalls += 1;
    if (failing.has(recordType)) return Promise.reject(new Error('secret title in an error'));
    return Promise.resolve(
      new Map(
        refs.map((ref) => [
          ref.id,
          hidden.has(ref.id)
            ? null
            : {
                typeLabel: recordType,
                reference: 'R-1',
                projectName: 'A1',
                title: 'Current title',
                status: 'open',
                dueDate: null,
                deepLink: `/${recordType}/${ref.id}`,
              },
        ]),
      ),
    );
  };

const namedStepType = defineNotificationType({
  ...workflowStepAssigned,
  typeKey: 'workflow.step_named',
  params: { stepKey: z.enum(['review']) },
  messages: { en: { title: 'Step {stepKey} is yours' }, ar: { title: 'الخطوة {stepKey} لك' } },
});

const feed = () =>
  new NotificationFeed({
    database,
    types: createNotificationTypeRegistry([workflowStepAssigned, namedStepType]),
    describers: new Map([
      ['submittal', port('submittal')],
      ['rfi', port('rfi')],
    ]),
    switches: switchesWithOff(),
    logger,
  });

/** Writes one row as the planner would have, and returns its id and record id. */
async function seed(
  overrides: {
    recordType?: string;
    typeKey?: string;
    recipient?: string;
    projectId?: string;
  } = {},
): Promise<{ id: string; recordId: string; seq: number }> {
  const recordId = randomUUID();
  const { rows } = await postgres.adminPool.query<{ id: string; seq: string }>(
    `insert into notification (tenant_id, owner_org_id, recipient_user_id, event_id, type_key,
       class, urgency, record_type, record_id, params, reasons, group_key, project_id)
     values ($1, $2, $3, $4, $5, 'assignment', 'normal', $6, $7, $8,
       '{assignee}', 'g', $9) returning id, seq`,
    [
      TENANT,
      ORG,
      overrides.recipient ?? USER,
      randomUUID(),
      overrides.typeKey ?? 'workflow.step_assigned',
      overrides.recordType ?? 'submittal',
      recordId,
      overrides.typeKey === 'workflow.step_named' ? { stepKey: 'review' } : {},
      overrides.projectId ?? null,
    ],
  );
  return { id: rows[0]?.id ?? '', recordId, seq: Number(rows[0]?.seq) };
}

const seedMany = (count: number) =>
  postgres.adminPool.query(
    `insert into notification (tenant_id, owner_org_id, recipient_user_id, event_id, type_key,
       class, urgency, record_type, record_id, params, reasons, group_key)
     select $1, $2, $3, gen_random_uuid(), 'workflow.step_assigned', 'assignment', 'normal',
       'submittal', gen_random_uuid(), '{}', '{assignee}', 'g'
     from generate_series(1, $4)`,
    [TENANT, ORG, USER, count],
  );

beforeAll(async () => {
  postgres = await startPostgres();
  const admin = drizzle(postgres.adminPool);
  await admin.insert(tenants).values({ id: TENANT, name: 'Tenant A' });
  await admin.insert(organisations).values({
    id: ORG,
    tenantId: TENANT,
    legalNameEn: 'Org',
    partyTypes: ['supervision_consultant'],
  });
  await postgres.adminPool.query(
    `insert into projects (id, tenant_id, name, code) values ($1, $2, 'A1', 'A1')`,
    [PROJECT, TENANT],
  );
  await admin
    .insert(users)
    .values([USER, OTHER].map((id) => ({ id, tenantId: TENANT, displayName: 'U' })));
  const poolSettings = { poolMax: 4, connectTimeoutMs: 5_000, statementTimeoutMs: 10_000 };
  database = new Database(
    createPool({ url: postgres.urlFor('pm_app'), ...poolSettings }, (error) => {
      throw error;
    }),
    poolSettings.statementTimeoutMs,
  );
});

beforeEach(async () => {
  hidden = new Set();
  failing = new Set();
  describeCalls = 0;
  logger = recordingLogger();
  await postgres.adminPool.query('delete from notification');
});

afterAll(async () => {
  await database.onApplicationShutdown();
  await postgres.stop();
});

describe('the reader', () => {
  it('takes their organisation from the principal and their language from the user row', async () => {
    const principal = { tenantId: TENANT, userId: USER, orgId: ORG };
    expect(await feed().viewerFor(principal)).toMatchObject({ organisationId: ORG, locale: 'en' });
    await postgres.adminPool.query(`update users set locale = 'ar' where id = $1`, [USER]);
    expect(await feed().viewerFor(principal)).toMatchObject({ userId: USER, locale: 'ar' });
    await postgres.adminPool.query(`update users set locale = 'en' where id = $1`, [USER]);
  });
});

describe('listing', () => {
  it('returns the newest first with the title and the record as they are now', async () => {
    const first = await seed();
    const second = await seed({ typeKey: 'workflow.step_named', recordType: 'rfi' });
    const page = await feed().list(viewer, { limit: 10 });
    expect(page.items.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(page.items[0]).toMatchObject({
      title: 'Step review is yours',
      record: { type: 'rfi', id: second.recordId, title: 'Current title' },
      readAt: null,
      reasons: ['assignee'],
    });
    expect(page.nextBefore).toBeNull();
    expect((await feed().list({ ...viewer, locale: 'ar' }, { limit: 1 })).items[0]?.title).toBe(
      'الخطوة review لك',
    );
  });

  it('pages by a cursor without repeating or skipping, asking each module once per page', async () => {
    const rows = [await seed(), await seed(), await seed()];
    const first = await feed().list(viewer, { limit: 2 });
    expect(describeCalls).toBe(1);
    const rest = await feed().list(viewer, { limit: 2, before: first.nextBefore ?? 0 });
    expect([...first.items, ...rest.items].map((item) => item.id)).toEqual(
      rows.map((row) => row.id).reverse(),
    );
    expect(rest.nextBefore).toBeNull();
  });

  it('leaves out what the reader may no longer open, and what no module can describe', async () => {
    const kept = await seed();
    hidden.add((await seed()).recordId);
    await seed({ recordType: 'unknown' });
    await seed({ typeKey: 'workflow.retired' });
    expect((await feed().list(viewer, { limit: 10 })).items.map((item) => item.id)).toEqual([
      kept.id,
    ]);
    expect(await feed().unreadCount(viewer)).toEqual({ count: 1, capped: false });
  });

  it('leaves out a module that fails, and logs ids only', async () => {
    const kept = await seed();
    await seed({ recordType: 'rfi' });
    failing.add('rfi');
    expect((await feed().list(viewer, { limit: 10 })).items.map((item) => item.id)).toEqual([
      kept.id,
    ]);
    expect(await feed().unreadCount(viewer)).toEqual({ count: 1, capped: false });
    expect(logger.lines.join()).toContain('rfi');
    expect(logger.lines.join()).not.toContain('secret title');
  });

  it('shows a colleague nothing', async () => {
    await seed();
    expect((await feed().list(colleague, { limit: 10 })).items).toEqual([]);
    expect(await feed().unreadCount(colleague)).toEqual({ count: 0, capped: false });
  });

  it('gives no one a way into another feed by forging the position', async () => {
    await seed();
    const forged = { limit: 10, before: Number.MAX_SAFE_INTEGER };
    expect((await feed().list(colleague, forged)).items).toEqual([]);
    expect((await feed().list(viewer, forged)).items.length).toBeGreaterThan(0);
  });
});

describe('the unread count', () => {
  it('stops at 99 and says so', async () => {
    await seedMany(120);
    expect(await feed().unreadCount(viewer)).toEqual({ count: 99, capped: true });
  });

  it('reads at most 500 rows, so a long hidden run cannot make it unbounded', async () => {
    const old = await seed();
    await seedMany(600);
    const { rows } = await postgres.adminPool.query<{ record_id: string }>(
      'select record_id from notification where id <> $1',
      [old.id],
    );
    hidden = new Set(rows.map((row) => row.record_id));
    expect(await feed().unreadCount(viewer)).toEqual({ count: 0, capped: false });
    expect(describeCalls).toBe(5);
  });
});

describe('marking as read', () => {
  it('marks one, keeps its first read time, and drops it from the count', async () => {
    const row = await seed();
    expect(await feed().markRead(viewer, row.id)).toBe(true);
    const readAt = (await feed().list(viewer, { limit: 1 })).items[0]?.readAt;
    expect(readAt).toBeInstanceOf(Date);
    expect(await feed().markRead(viewer, row.id)).toBe(true);
    expect((await feed().list(viewer, { limit: 1 })).items[0]?.readAt).toEqual(readAt);
    expect(await feed().unreadCount(viewer)).toEqual({ count: 0, capped: false });
  });

  it('answers the same for a hidden, a foreign and an unknown id', async () => {
    const row = await seed();
    const foreign = await seed({ recipient: OTHER });
    hidden.add(row.recordId);
    for (const id of [row.id, foreign.id, randomUUID()]) {
      expect(await feed().markRead(viewer, id)).toBe(false);
    }
  });

  it('marks all up to the watermark, so a later arrival stays unread', async () => {
    await seed();
    const seen = await seed();
    await seed();
    await feed().markAllRead(viewer, seen.seq);
    expect(await feed().unreadCount(viewer)).toEqual({ count: 1, capped: false });
    expect(await feed().unreadCount(colleague)).toEqual({ count: 0, capped: false });
  });
});

/** RULINGS §15: `active` and `suspended` read; `invited`, `removed` and soft-deleted see nothing. */
describe('the state of the organisation on the project of a notification', () => {
  const place = async (status: string, extra: { deleted?: boolean } = {}) => {
    await postgres.adminPool.query('delete from participants where project_id = $1', [PROJECT]);
    await postgres.adminPool.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
         deleted_at)
       values ($1, $2, $3, 'supervision_consultant', $4, ${extra.deleted ? 'now()' : 'null'})`,
      [TENANT, PROJECT, ORG, status],
    );
  };
  const listed = async () =>
    (await feed().list(viewer, { limit: 10 })).items.map((item) => item.id);

  it.each(['active', 'suspended'])('%s lists, counts and marks', async (status) => {
    await place(status);
    const row = await seed({ projectId: PROJECT });
    expect(await listed()).toEqual([row.id]);
    expect(await feed().unreadCount(viewer)).toEqual({ count: 1, capped: false });
    expect(await feed().markRead(viewer, row.id)).toBe(true);
    expect(await feed().unreadCount(viewer)).toEqual({ count: 0, capped: false });
  });

  it.each([
    ['invited', () => place('invited')],
    ['removed', () => place('removed')],
    ['soft-deleted', () => place('active', { deleted: true })],
    [
      'absent',
      () => postgres.adminPool.query('delete from participants where project_id = $1', [PROJECT]),
    ],
  ])('%s shows nothing of it, and marks nothing', async (_state, arrange) => {
    await arrange();
    const global = await seed();
    const row = await seed({ projectId: PROJECT });
    expect(await listed()).toEqual([global.id]);
    expect(await feed().unreadCount(viewer)).toEqual({ count: 1, capped: false });
    expect(await feed().markRead(viewer, row.id)).toBe(false);
    await feed().markAllRead(viewer, row.seq);
    const { rows } = await postgres.adminPool.query<{ read_at: Date | null }>(
      'select read_at from notification where id = $1',
      [row.id],
    );
    expect(rows[0]?.read_at).toBeNull();
  });

  it('shows the same rows again, still unread, once a removed organisation is active', async () => {
    await place('removed');
    const row = await seed({ projectId: PROJECT });
    expect(await listed()).toEqual([]);
    await place('active');
    expect(await listed()).toEqual([row.id]);
    expect(await feed().unreadCount(viewer)).toEqual({ count: 1, capped: false });
  });
});

describe('the query plans', () => {
  it.each([
    ['the list', 'notification_feed_idx', false],
    ['the unread batch', 'notification_unread_idx', true],
  ])('%s reads in index order, without a sort', async (_name, index, unreadOnly) => {
    await seedMany(2000);
    await postgres.adminPool.query('analyze notification');
    const scope = { tenantId: TENANT, partyOrgId: ORG, principalKeys: [`user:${USER}`] };
    const plan = await database.withScope(scope, async (tx) => {
      for (const off of ['enable_seqscan', 'enable_bitmapscan', 'enable_sort']) {
        await tx.execute(sql.raw(`set local ${off} = off`));
      }
      const query = feedRows(tx, viewer, { limit: 100, unreadOnly }) as unknown as SQLWrapper;
      const { rows } = await tx.execute(sql`explain (costs off) ${query}`);
      return rows.map((line) => line['QUERY PLAN']).join('\n');
    });
    expect(plan).toContain(index);
    expect(plan).not.toContain('Sort');
  });
});
