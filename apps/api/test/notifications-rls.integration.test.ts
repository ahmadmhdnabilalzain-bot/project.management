import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  notificationPreferences,
  notifications,
  notificationUserSettings,
} from '../src/modules/platform/notifications/persistence/notification.schema.js';
import type { RequestScope } from '../src/platform/database/scope-transaction.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

/**
 * Who can see a notification (ADR-0015 D8 as amended): one person, acting for the organisation
 * the row was made for. The planner writes with only the tenant bound. Each policy has a
 * mutation case that drops it in a rolled-back transaction and shows the leak it prevents.
 */
const IDS = {
  tenant: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  otherTenant: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  org: '11111111-1111-4111-8111-111111111111',
  otherOrg: '22222222-2222-4222-8222-222222222222',
  owner: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a',
  colleague: '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b',
} as const;
const EVENT_ID = randomUUID();

const owner: RequestScope = {
  tenantId: IDS.tenant,
  partyOrgId: IDS.org,
  principalKeys: [`user:${IDS.owner}`],
};

let postgres: MigratedPostgres;
let database: ReturnType<MigratedPostgres['createAppDatabase']>;

/** What the planner does: insert with only the tenant bound, ignoring a redelivery. */
const plan = () =>
  database.withTenant(IDS.tenant, (tx) =>
    tx
      .insert(notifications)
      .values({
        tenantId: IDS.tenant,
        ownerOrgId: IDS.org,
        recipientUserId: IDS.owner,
        eventId: EVENT_ID,
        typeKey: 'workflow.step_assigned',
        class: 'assignment',
        urgency: 'normal',
        recordType: 'submittal',
        recordId: randomUUID(),
        params: {},
        reasons: ['assignee'],
        groupKey: 'submittal:1',
      })
      .onConflictDoNothing(),
  );

const countAs = async (scope: RequestScope): Promise<number> =>
  database.withScope(scope, async (tx) => (await tx.select().from(notifications)).length);

const markReadAs = async (scope: RequestScope): Promise<number> =>
  database.withScope(scope, async (tx) => {
    const result = await tx.update(notifications).set({ readAt: sql`now()` });
    return result.rowCount ?? 0;
  });

/** Rows `statement` touches as `pm_app` under `scope` after `mutation`, all rolled back. */
async function countWithout(
  mutation: string,
  scope: RequestScope,
  statement = 'select id from notification',
): Promise<number> {
  const client: pg.PoolClient = await postgres.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(mutation);
    await client.query('set local role pm_app');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.party_org_id', $2, true), set_config('app.principal_keys', $3, true)`,
      [scope.tenantId, scope.partyOrgId, scope.principalKeys?.join(',')],
    );
    return (await client.query(statement)).rowCount ?? 0;
  } finally {
    await client.query('rollback');
    client.release();
  }
}

const strangers: readonly (readonly [string, RequestScope])[] = [
  ['a colleague', { ...owner, principalKeys: [`user:${IDS.colleague}`] }],
  ['the same person acting for another organisation', { ...owner, partyOrgId: IDS.otherOrg }],
  ['another tenant', { ...owner, tenantId: IDS.otherTenant }],
  ['no organisation', { tenantId: IDS.tenant, principalKeys: owner.principalKeys ?? [] }],
  ['no user', { tenantId: IDS.tenant, partyOrgId: IDS.org }],
];

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  database = postgres.createAppDatabase(4);
  const { adminPool } = postgres;
  await adminPool.query(`insert into tenants (id, name) values ($1, 'A'), ($2, 'B')`, [
    IDS.tenant,
    IDS.otherTenant,
  ]);
  await adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $3, 'One', '{developer}'), ($2, $3, 'Two', '{developer}')`,
    [IDS.org, IDS.otherOrg, IDS.tenant],
  );
  await adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $3, 'A'), ($2, $3, 'B')`,
    [IDS.owner, IDS.colleague, IDS.tenant],
  );
  await plan();
});

afterAll(async () => {
  await postgres.stop();
});

describe('notification row security', () => {
  it('lets the planner insert with only the tenant bound, once per event and person', async () => {
    expect((await plan()).rowCount).toBe(0);
    expect(await countAs(owner)).toBe(1);
  });

  it.each([
    ['RETURNING', 'returning id'],
    ['a conflict target', 'on conflict (tenant_id, recipient_user_id, event_id) do nothing'],
  ])('refuses the planner an insert with %s', async (_case, clause) => {
    await expect(
      database.withScope({ tenantId: IDS.tenant }, (tx) =>
        tx.execute(sql`
          insert into notification (tenant_id, owner_org_id, recipient_user_id, event_id, type_key,
            class, urgency, record_type, record_id, params, reasons, group_key)
          values (${IDS.tenant}, ${IDS.org}, ${IDS.owner}, ${randomUUID()}, 'workflow.step_assigned',
            'assignment', 'normal', 'submittal', ${randomUUID()}, '{}', '{assignee}', 'g')
          ${sql.raw(clause)}`),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it.each(strangers)('shows %s nothing and lets them mark nothing', async (_who, scope) => {
    expect(await countAs(scope)).toBe(0);
    expect(await markReadAs(scope)).toBe(0);
  });

  it('lets the recipient mark it read', async () => {
    expect(await markReadAs(owner)).toBe(1);
  });

  it.each([
    ['the recipient', { recipientUserId: IDS.colleague }],
    ['the record id', { recordId: IDS.colleague }],
    ['the record type', { recordType: 'rfi' }],
    ['the params', { params: { note: 'free text' } }],
  ])('does not let the application change %s', async (_column, change) => {
    await expect(
      database.withScope(owner, (tx) => tx.update(notifications).set(change)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('does not let the application delete a notification', async () => {
    await expect(database.withScope(owner, (tx) => tx.delete(notifications))).rejects.toMatchObject(
      { cause: { code: '42501' } },
    );
  });

  it.each([
    ['recipient_only', strangers[0]?.[1]],
    ['prv_owner_org', strangers[1]?.[1]],
  ])('would leak without the %s policy', async (policy, scope) => {
    expect(await countWithout('select 1', scope ?? owner)).toBe(0);
    expect(await countWithout(`drop policy ${policy} on notification`, scope ?? owner)).toBe(1);
  });

  it.each([
    ['recipient_only_update', strangers[0]?.[1]],
    ['prv_owner_org_update', strangers[1]?.[1]],
  ])('would let a stranger mark it read without the %s policy', async (policy, scope) => {
    // No WHERE clause, so PostgreSQL applies the UPDATE policies only.
    const markAll = 'update notification set read_at = now()';
    expect(await countWithout('select 1', scope ?? owner, markAll)).toBe(0);
    expect(
      await countWithout(`drop policy ${policy} on notification`, scope ?? owner, markAll),
    ).toBe(1);
  });
});

describe('notification preferences and settings', () => {
  const colleague: RequestScope = { ...owner, principalKeys: [`user:${IDS.colleague}`] };
  const mute = { tenantId: IDS.tenant, userId: IDS.owner, class: 'activity', channel: 'in_app' };

  beforeAll(async () => {
    await database.withScope(owner, async (tx) => {
      await tx.insert(notificationPreferences).values({ ...mute, enabled: false });
      await tx.insert(notificationUserSettings).values({ tenantId: IDS.tenant, userId: IDS.owner });
    });
  });

  it.each([
    ['a colleague', colleague],
    ['code that binds no person', { tenantId: IDS.tenant }],
  ])('shows %s neither the mutes nor the settings', async (_who, scope) => {
    const found = await database.withScope(scope, async (tx) => [
      ...(await tx.select().from(notificationPreferences)),
      ...(await tx.select().from(notificationUserSettings)),
    ]);
    expect(found).toEqual([]);
  });

  it('lets the owner upsert their own preference', async () => {
    const written = await database.withScope(owner, (tx) =>
      tx
        .insert(notificationPreferences)
        .values({ ...mute, enabled: false })
        .onConflictDoUpdate({
          target: [
            notificationPreferences.tenantId,
            notificationPreferences.userId,
            notificationPreferences.class,
            notificationPreferences.channel,
          ],
          set: { enabled: false },
        })
        .returning(),
    );
    expect(written).toHaveLength(1);
  });

  const mutedAmong = (scope: RequestScope, ids: readonly string[]) =>
    database.withScope(scope, async (tx) => {
      const { rows } = await tx.execute<{ user_id: string }>(
        sql`select user_id from notification_muted_recipients(${sql.param(ids)}::uuid[], 'activity', 'in_app') as muted(user_id)`,
      );
      return rows.map((row) => row.user_id);
    });

  it('tells the planner which of the named people muted a class, and no one else', async () => {
    const planner = { tenantId: IDS.tenant };
    expect(await mutedAmong(planner, [IDS.owner, IDS.colleague])).toEqual([IDS.owner]);
    expect(await mutedAmong(planner, [IDS.colleague])).toEqual([]);
  });

  it('answers nothing where a person is bound, as in every API request', async () => {
    expect(await mutedAmong(colleague, [IDS.owner])).toEqual([]);
    expect(await mutedAmong(owner, [IDS.owner])).toEqual([]);
  });

  it('answers nothing to another tenant, whatever ids it names', async () => {
    expect(await mutedAmong({ tenantId: IDS.otherTenant }, [IDS.owner])).toEqual([]);
  });

  it('would leak another tenant without the predicate in its body and its own policy', async () => {
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      const { rows } = await client.query<{ body: string }>(
        `select pg_get_functiondef('notification_muted_recipients(uuid[],text,text)'::regprocedure) as body`,
      );
      const original = rows[0]?.body ?? '';
      const mutated = original.replace(/p\.tenant_id = [^\n]+\n\s+AND /, '');
      expect(mutated).not.toBe(original);
      await client.query(mutated);
      // The definer's own policy is the second lock, so it goes too.
      await client.query('alter policy definer_read on notification_preference using (true)');
      await client.query('set local role pm_app');
      await client.query(`select set_config('app.tenant_id', $1, true)`, [IDS.otherTenant]);
      const leaked = await client.query(
        `select * from notification_muted_recipients($1::uuid[], 'activity', 'in_app')`,
        [[IDS.owner]],
      );
      expect(leaked.rows).toHaveLength(1);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('refuses more than 1000 ids', async () => {
    const ids = Array.from({ length: 1001 }, () => IDS.owner);
    await expect(mutedAmong({ tenantId: IDS.tenant }, ids)).rejects.toMatchObject({
      cause: { code: '54000' },
    });
  });

  it('does not let a colleague change them', async () => {
    const changed = await database.withScope(colleague, async (tx) => [
      (await tx.update(notificationPreferences).set({ enabled: true })).rowCount,
      (await tx.update(notificationUserSettings).set({ digits: 'arab' })).rowCount,
    ]);
    expect(changed).toEqual([0, 0]);
  });

  it('does not let a colleague create them in another name', async () => {
    await expect(
      database.withScope(colleague, (tx) =>
        tx.insert(notificationPreferences).values({ ...mute, channel: 'email', enabled: false }),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('lets the owner change them, but never whose they are', async () => {
    const changed = await database.withScope(owner, async (tx) => [
      (await tx.update(notificationPreferences).set({ enabled: true })).rowCount,
      (await tx.update(notificationUserSettings).set({ digits: 'arab' })).rowCount,
    ]);
    expect(changed).toEqual([1, 1]);
    for (const change of [
      (tx: TenantTransaction) => tx.update(notificationPreferences).set({ userId: IDS.colleague }),
      (tx: TenantTransaction) => tx.update(notificationUserSettings).set({ userId: IDS.colleague }),
    ]) {
      await expect(database.withScope(owner, change)).rejects.toMatchObject({
        cause: { code: '42501' },
      });
    }
  });

  it.each([{ class: 'outcome' }, { channel: 'email' }])(
    'does not let even the owner rewrite a preference into %o',
    async (change) => {
      await expect(
        database.withScope(owner, (tx) => tx.update(notificationPreferences).set(change)),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
    },
  );

  it.each(['notification_preference', 'notification_user_settings'])(
    'would let a colleague change %s without its update policy',
    async (table) => {
      const column = table === 'notification_preference' ? 'enabled = true' : "digits = 'latn'";
      const change = `update ${table} set ${column}`;
      expect(await countWithout('select 1', colleague, change)).toBe(0);
      expect(
        await countWithout(`drop policy recipient_only_update on ${table}`, colleague, change),
      ).toBe(1);
    },
  );

  it.each([
    [
      'notification_preference',
      `insert into notification_preference (tenant_id, user_id, class, channel, enabled)
       values ('${IDS.tenant}', '${IDS.owner}', 'outcome', 'email', false)`,
    ],
    [
      'notification_user_settings',
      `insert into notification_user_settings (tenant_id, user_id)
       values ('${IDS.tenant}', '${IDS.owner}') on conflict do nothing`,
    ],
  ])('holds inserts into %s to the person with a policy', async (table, statement) => {
    await expect(countWithout('select 1', colleague, statement)).rejects.toMatchObject({
      code: '42501',
    });
    await expect(
      countWithout(`drop policy recipient_only_insert on ${table}`, colleague, statement),
    ).resolves.toBeGreaterThanOrEqual(0);
  });

  it.each(['Mars/Base', '', 'Dubai', '+04:00'])('refuses the time zone "%s"', async (timezone) => {
    await expect(
      database.withScope(owner, (tx) => tx.update(notificationUserSettings).set({ timezone })),
    ).rejects.toMatchObject({ cause: { code: '23514' } });
  });

  it('accepts a real time zone', async () => {
    const result = await database.withScope(owner, (tx) =>
      tx.update(notificationUserSettings).set({ timezone: 'Europe/London' }),
    );
    expect(result.rowCount).toBe(1);
  });
});

describe('the unread index', () => {
  it('serves the unread feed of one person', async () => {
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query('set local enable_seqscan = off');
      const { rows } = await client.query<{ 'QUERY PLAN': string }>(
        `explain select id from notification
          where tenant_id = $1 and recipient_user_id = $2 and read_at is null
          order by seq desc limit 100`,
        [IDS.tenant, IDS.owner],
      );
      expect(rows.map((row) => row['QUERY PLAN']).join()).toContain('notification_unread_idx');
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});

describe('the grants on the notification tables', () => {
  it('are exactly these, column by column, for every role but the owner', async () => {
    const { rows } = await postgres.adminPool.query<{ held: string }>(
      `select format('%s %s %s %s', r.rolname, c.relname, p.privilege,
                     string_agg(a.attname, ',' order by a.attname)) as held
         from pg_class c
         join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
         cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p(privilege)
         join pg_roles r on starts_with(r.rolname, 'pm_') and r.rolname <> 'pm_migrator'
        where c.relname like 'notification%' and c.relkind = 'r'
          and has_column_privilege(r.oid, c.oid, a.attnum, p.privilege)
        group by r.rolname, c.relname, p.privilege
        order by 1`,
    );
    const table = await postgres.adminPool.query<{ held: string }>(
      `select format('%s %s %s', r.rolname, c.relname, p.privilege) as held
         from pg_class c
         cross join unnest(array['DELETE', 'TRUNCATE', 'TRIGGER']) as p(privilege)
         join pg_roles r on starts_with(r.rolname, 'pm_') and r.rolname <> 'pm_migrator'
        where c.relname like 'notification%' and c.relkind = 'r'
          and has_table_privilege(r.oid, c.oid, p.privilege)`,
    );
    expect(table.rows).toEqual([]);
    expect(rows.map((row) => row.held)).toMatchInlineSnapshot(`
      [
        "pm_app notification INSERT class,created_at,event_id,group_key,id,owner_org_id,params,project_id,read_at,reasons,recipient_user_id,record_id,record_type,seq,tenant_id,type_key,urgency",
        "pm_app notification SELECT class,created_at,event_id,group_key,id,owner_org_id,params,project_id,read_at,reasons,recipient_user_id,record_id,record_type,seq,tenant_id,type_key,urgency",
        "pm_app notification UPDATE read_at",
        "pm_app notification_delivery INSERT class,created_at,event_id,expired_leases,failure_code,id,lease_token,lease_until,owner_org_id,project_id,recipient_user_id,record_id,record_type,sent_at,status,suppress_reason,tenant_id",
        "pm_app notification_delivery SELECT class,created_at,event_id,expired_leases,failure_code,id,lease_token,lease_until,owner_org_id,project_id,recipient_user_id,record_id,record_type,sent_at,status,suppress_reason,tenant_id",
        "pm_app notification_delivery UPDATE expired_leases,failure_code,lease_token,lease_until,sent_at,status,suppress_reason",
        "pm_app notification_preference INSERT channel,class,enabled,row_version,tenant_id,user_id",
        "pm_app notification_preference SELECT channel,class,enabled,row_version,tenant_id,user_id",
        "pm_app notification_preference UPDATE enabled",
        "pm_app notification_user_settings INSERT digest_enabled,digest_local_time,digits,quiet_end,quiet_start,row_version,tenant_id,timezone,user_id",
        "pm_app notification_user_settings SELECT digest_enabled,digest_local_time,digits,quiet_end,quiet_start,row_version,tenant_id,timezone,user_id",
        "pm_app notification_user_settings UPDATE digest_enabled,digest_local_time,digits,quiet_end,quiet_start,timezone",
        "pm_notification_definer notification_preference SELECT channel,class,enabled,tenant_id,user_id",
      ]
    `);
  });
});
