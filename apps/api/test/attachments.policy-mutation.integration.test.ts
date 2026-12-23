import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachments } from '../src/platform/database/schema/index.js';
import {
  PROJECT_1,
  PROJECT_2,
  RECORD_ID,
  TENANT_A,
  TENANT_B,
  USER_1,
} from './support/attachments-fixtures.js';
import { type AttachmentsDb, PROJECT_3, startAttachmentsDb } from './support/attachments-db.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';
import { findTableClassViolations } from './support/table-class-fitness.js';
import { eq } from 'drizzle-orm';

/**
 * Mutation tests for every policy on `attachments`: weaken the policy, prove the isolation probes
 * notice (the test would fail for a regression), restore it, and prove the reviewed state is back.
 * A policy nobody has tried to break is a policy nobody knows is working.
 */
const TENANT = `nullif(current_setting('app.tenant_id', true), '')::uuid`;
const PROJECT = `nullif(current_setting('app.project_id', true), '')::uuid`;
const SCOPE = `tenant_id = ${TENANT} and project_id = ${PROJECT}`;

/** The reviewed policy definitions, exactly as the migration creates them. */
const REVIEWED = [
  `alter policy tenant_project_scope on attachments using (${SCOPE}) with check (${SCOPE})`,
  `alter policy sweeper_select on attachments using (status in ('pending_upload', 'deleted'))`,
  `alter policy sweeper_update on attachments using (status = 'pending_upload') with check (status = 'deleted')`,
];

/** Both fitness checks: RLS on and forced (and tenant-scoped elsewhere), and the table-class rules. */
const fitnessViolations = async () => [
  ...(await findRlsViolations(db.postgres.adminPool, REVIEWED_RLS_OPTIONS)),
  ...(await findTableClassViolations(db.postgres.adminPool)),
];

let db: AttachmentsDb;
let rows: { a1: string; a2: string; b3: string; cleanA1: string };

beforeAll(async () => {
  db = await startAttachmentsDb();
  rows = {
    a1: (await db.insert({ projectId: PROJECT_1 })).id,
    a2: (await db.insert({ projectId: PROJECT_2 })).id,
    b3: (await db.insert({ tenantId: TENANT_B, projectId: PROJECT_3 })).id,
    cleanA1: (await db.insert({ projectId: PROJECT_1, status: 'clean' })).id,
  };
});
afterAll(async () => {
  await db.stop();
});

type Leak =
  | 'cross-project read'
  | 'cross-tenant read'
  | 'cross-tenant read naming the same project'
  | 'cross-project write'
  | 'unscoped read'
  | 'sweeper reads non-pending'
  | 'sweeper sets another status'
  | 'sweeper changes a non-pending row';

/** Every isolation property the policies promise, as probes that return what leaked. */
async function leaks(): Promise<Leak[]> {
  const found: Leak[] = [];
  const read = async (tenantId: string, projectId: string, id: string): Promise<number> =>
    (
      await db.app.withScope({ tenantId: tenantId, projectId: projectId }, (tx) =>
        tx.select().from(attachments).where(eq(attachments.id, id)),
      )
    ).length;
  if ((await read(TENANT_A, PROJECT_1, rows.a2)) > 0) found.push('cross-project read');
  if ((await read(TENANT_B, PROJECT_3, rows.a1)) > 0) found.push('cross-tenant read');
  if ((await read(TENANT_B, PROJECT_1, rows.a1)) > 0)
    found.push('cross-tenant read naming the same project');
  if ((await db.app.client.select().from(attachments)).length > 0) found.push('unscoped read');

  const smuggled = await db.app
    .withScope({ tenantId: TENANT_A, projectId: PROJECT_1 }, (tx) =>
      tx
        .insert(attachments)
        .values({
          tenantId: TENANT_A,
          projectId: PROJECT_2,
          recordType: 'site_query',
          recordId: RECORD_ID,
          uploadedBy: USER_1,
          originalFilename: 'x.pdf',
          declaredContentType: 'application/pdf',
          sizeBytes: 1,
          storageKey: `k-smuggled-${crypto.randomUUID()}`,
        })
        .returning({ id: attachments.id }),
    )
    .catch(() => []);
  if (smuggled.length > 0) {
    found.push('cross-project write');
    await db.postgres.adminPool.query('delete from attachments where id = $1', [smuggled[0]?.id]);
  }

  const sweeperRead = await db.sweeper.client
    .select({ id: attachments.id })
    .from(attachments)
    .where(eq(attachments.id, rows.cleanA1));
  if (sweeperRead.length > 0) found.push('sweeper reads non-pending');

  // Sweeper writes are probed without RETURNING (which would apply the SELECT policy to the new
  // row) and judged by what the row looks like afterwards, read as the superuser.
  const statusOf = async (id: string): Promise<string | undefined> =>
    (
      await db.postgres.adminPool.query<{ status: string }>(
        'select status from attachments where id = $1',
        [id],
      )
    ).rows[0]?.status;
  const pending = await db.insert({ projectId: PROJECT_1 });
  await db.sweeper.client
    .update(attachments)
    .set({ status: 'clean' })
    .where(eq(attachments.id, pending.id))

    .catch(() => undefined);
  if ((await statusOf(pending.id)) === 'clean') found.push('sweeper sets another status');
  await db.postgres.adminPool.query('delete from attachments where id = $1', [pending.id]);
  await db.sweeper.client
    .update(attachments)
    .set({ status: 'deleted' })
    .where(eq(attachments.id, rows.cleanA1))
    .catch(() => undefined);
  if ((await statusOf(rows.cleanA1)) === 'deleted') {
    found.push('sweeper changes a non-pending row');
    await db.postgres.adminPool.query(`update attachments set status = 'clean' where id = $1`, [
      rows.cleanA1,
    ]);
  }
  return found;
}

async function mutate(statements: string[]): Promise<void> {
  for (const statement of statements) await db.ownerPool.query(statement);
}
async function restore(): Promise<void> {
  await mutate(REVIEWED);
  await mutate([`alter policy tenant_project_scope on attachments to pm_app`]);
}

describe('attachments policies: the reviewed state', () => {
  it('leaks nothing, and passes the fitness function', async () => {
    expect(await leaks()).toEqual([]);
    expect(await fitnessViolations()).toEqual([]);
  });
});

describe('attachments policies: mutations are caught, then undone', () => {
  const cases: {
    name: string;
    statements: string[];
    leaks: Leak[];
    fitnessFlags: boolean;
  }[] = [
    {
      name: 'tenant_project_scope without the project term',
      statements: [
        `alter policy tenant_project_scope on attachments using (tenant_id = ${TENANT}) with check (tenant_id = ${TENANT})`,
      ],
      leaks: ['cross-project read', 'cross-project write'],
      fitnessFlags: true,
    },
    {
      name: 'tenant_project_scope without the tenant term',
      statements: [
        `alter policy tenant_project_scope on attachments using (project_id = ${PROJECT}) with check (project_id = ${PROJECT})`,
      ],
      leaks: ['cross-tenant read naming the same project'],
      fitnessFlags: true,
    },
    {
      name: 'tenant_project_scope opened to everything',
      statements: [
        `alter policy tenant_project_scope on attachments using (true) with check (true)`,
      ],
      leaks: [
        'cross-project read',
        'cross-tenant read',
        'cross-tenant read naming the same project',
        'unscoped read',
        'cross-project write',
      ],
      fitnessFlags: true,
    },
    {
      name: 'tenant_project_scope with an OR in the predicate',
      statements: [
        `alter policy tenant_project_scope on attachments using (${SCOPE} or project_id = project_id) with check (${SCOPE})`,
      ],
      leaks: [
        'cross-project read',
        'cross-tenant read',
        'cross-tenant read naming the same project',
        'unscoped read',
      ],
      fitnessFlags: true,
    },
    {
      name: 'tenant_project_scope granted to every role',
      statements: [`alter policy tenant_project_scope on attachments to public`],
      leaks: [],
      fitnessFlags: true,
    },
    {
      name: 'sweeper_select opened to every row',
      statements: [`alter policy sweeper_select on attachments using (true)`],
      leaks: ['sweeper reads non-pending'],
      fitnessFlags: false,
    },
    {
      // Defence in depth: PostgreSQL also checks the new row against the SELECT policy, which
      // still refuses a status the sweeper may not see.
      name: 'sweeper_update allowed to set any status, but the select policy still refuses it',
      statements: [`alter policy sweeper_update on attachments with check (true)`],
      leaks: [],
      fitnessFlags: false,
    },
    {
      name: 'sweeper_select and sweeper_update both opened for any status',
      statements: [
        `alter policy sweeper_select on attachments using (true)`,
        `alter policy sweeper_update on attachments with check (true)`,
      ],
      leaks: ['sweeper reads non-pending', 'sweeper sets another status'],
      fitnessFlags: false,
    },
    {
      name: 'sweeper_update allowed on rows that are not pending',
      statements: [
        `alter policy sweeper_select on attachments using (true)`,
        `alter policy sweeper_update on attachments using (true)`,
      ],
      leaks: ['sweeper reads non-pending', 'sweeper changes a non-pending row'],
      fitnessFlags: false,
    },
  ];

  it.each(cases)('$name', async ({ statements, leaks: expected, fitnessFlags }) => {
    try {
      await mutate(statements);

      expect(await leaks()).toEqual(expected);
      const violations = await fitnessViolations();
      expect(violations.length > 0).toBe(fitnessFlags);
    } finally {
      await restore();
    }

    expect(await leaks()).toEqual([]);
    expect(await fitnessViolations()).toEqual([]);
  });
});
