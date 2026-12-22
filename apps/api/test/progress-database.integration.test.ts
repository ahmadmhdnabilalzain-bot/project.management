import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  LEAVES,
  ORG,
  OTHER_PROJECT,
  PEOPLE,
  PROJECT,
  ROOT_NODE,
  seedProgressScenario,
  TENANT,
} from './support/progress-scenario.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/**
 * What the database itself refuses (migration M04-2a), whatever the application does. Each
 * statement here goes past the service, as the superuser or as the runtime role `pm_app`.
 */
let postgres: WorkflowPostgres;
let database: Database;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  database = postgres.createAppDatabase(2);
  await seedProgressScenario(postgres.adminPool);
}, 120_000);

afterAll(async () => {
  await postgres.stop();
});

const admin = (text: string, values: unknown[] = []) => postgres.adminPool.query(text, values);

async function insertEntry(
  node: string,
  options: { ppm?: number; asOf?: string; reason?: string; org?: string } = {},
): Promise<string> {
  const id = randomUUID();
  await admin(
    `insert into progress_entry
       (id, tenant_id, project_id, wbs_node_id, as_of_date, claimed_by, claimed_by_org_id,
        claimed_ppm, correction_reason)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      TENANT,
      PROJECT,
      node,
      options.asOf ?? '2026-01-10',
      PEOPLE.engineer.userId,
      options.org ?? ORG.main,
      options.ppm ?? 500_000,
      options.reason ?? null,
    ],
  );
  return id;
}

async function insertDecision(
  entryId: string,
  ppm: number,
  options: { user?: string; org?: string } = {},
): Promise<string> {
  const id = randomUUID();
  await admin(
    `insert into progress_verification
       (id, tenant_id, project_id, entry_id, wbs_node_id, status, verified_ppm, verified_by,
        verified_by_org_id)
     select $1, tenant_id, project_id, id, wbs_node_id, 'accepted', $3, $4, $5
     from progress_entry where id = $2`,
    [id, entryId, ppm, options.user ?? PEOPLE.resident.userId, options.org ?? ORG.consultant],
  );
  return id;
}

const asApp = (statement: ReturnType<typeof sql>) =>
  database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) => tx.execute(statement));

const refusal = (constraint: string) => ({ constraint });

describe('claims', () => {
  it('are made on a live leaf only', async () => {
    await expect(insertEntry(ROOT_NODE)).rejects.toMatchObject(refusal('progress_entry_leaf'));

    await admin('update wbs_nodes set deleted_at = now() where id = $1', [LEAVES.subcontracted.id]);
    await expect(insertEntry(LEAVES.subcontracted.id)).rejects.toMatchObject(
      refusal('progress_entry_leaf'),
    );
  });

  it('are never dated before 2000', async () => {
    await expect(insertEntry(LEAVES.concrete.id, { asOf: '1999-12-31' })).rejects.toMatchObject(
      refusal('progress_entry_as_of'),
    );
  });

  it('keep a node from getting children', async () => {
    await insertEntry(LEAVES.concrete.id);

    await expect(
      admin(
        `insert into wbs_nodes
           (tenant_id, project_id, parent_id, node_type, code, name_en, path, depth,
            created_by, updated_by)
         values ($1, $2, $3, 'activity', 'A1', 'A1', '/ROOT/CON/A1', 2, $4, $4)`,
        [TENANT, PROJECT, LEAVES.concrete.id, PEOPLE.manager.userId],
      ),
    ).rejects.toMatchObject(refusal('progress_node_has_entries'));
  });

  it('show no row outside the project of the transaction', async () => {
    const rows = await database.withScope({ tenantId: TENANT, projectId: OTHER_PROJECT }, (tx) =>
      tx.execute('select id from progress_entry'),
    );

    expect(rows.rows).toEqual([]);
  });
});

describe('decisions', () => {
  it('are not made by the claimant or anyone of the claimant organisation', async () => {
    const entry = await insertEntry(LEAVES.concrete.id);

    await expect(insertDecision(entry, 1, { user: PEOPLE.engineer.userId })).rejects.toMatchObject(
      refusal('progress_verification_not_maker'),
    );
    await expect(insertDecision(entry, 1, { org: ORG.main })).rejects.toMatchObject(
      refusal('progress_verification_not_maker'),
    );
  });

  it('never certify a claim that a correction replaced', async () => {
    const replaced = await insertEntry(LEAVES.concrete.id);
    await insertEntry(LEAVES.concrete.id, { ppm: 1, reason: 'Wrong bay' });

    await expect(insertDecision(replaced, 500_000)).rejects.toMatchObject(
      refusal('progress_verification_superseded'),
    );
  });

  it.each(['progress_entry', 'progress_verification'])('%s is append only', async (table) => {
    const entry = await insertEntry(LEAVES.concrete.id);
    await insertDecision(entry, 500_000);

    for (const statement of [
      `update ${table} set tenant_id = tenant_id`,
      `delete from ${table}`,
      `truncate ${table} cascade`,
    ]) {
      await expect(admin(statement)).rejects.toMatchObject(refusal('progress_append_only'));
    }
  });
});

describe('the derived current value, as the runtime role', () => {
  const node = LEAVES.steps.id;
  let older: string;
  let newest: string;

  beforeAll(async () => {
    const first = await insertEntry(node, { ppm: 400_000, asOf: '2026-01-01' });
    older = await insertDecision(first, 400_000);
    const second = await insertEntry(node, { ppm: 700_000, asOf: '2026-01-02' });
    newest = await insertDecision(second, 700_000);
    await admin(
      `insert into progress_leaf_current
         (tenant_id, project_id, wbs_node_id, claimed_entry_id, claimed_ppm, claimed_as_of,
          certified_verification_id, certified_ppm, certified_as_of, certified_entry_seq)
       select $1, $2, $3, e.id, e.claimed_ppm, e.as_of_date, $4, e.claimed_ppm, e.as_of_date,
              e.entry_seq
       from progress_entry e where e.id = $5`,
      [TENANT, PROJECT, node, newest, second],
    );
  });

  it.each([
    ['a certified value of its own', sql`certified_ppm = 1000000`],
    [
      'no certified value',
      sql`certified_verification_id = null, certified_ppm = null,
        certified_as_of = null, certified_entry_seq = null`,
    ],
    ['a claimed value of its own', sql`claimed_ppm = 1000000`],
  ])('cannot write %s', async (_what, assignment) => {
    await expect(
      asApp(sql`update progress_leaf_current set ${assignment} where wbs_node_id = ${node}`),
    ).rejects.toMatchObject({ cause: refusal('progress_leaf_current_ledger') });
  });

  it('cannot move the certified value back to an older decision', async () => {
    await expect(
      asApp(sql`
        update progress_leaf_current c
        set certified_verification_id = v.id, certified_ppm = v.verified_ppm,
            certified_as_of = e.as_of_date, certified_entry_seq = e.entry_seq
        from progress_verification v join progress_entry e on e.id = v.entry_id
        where v.id = ${older} and c.wbs_node_id = ${node}
      `),
    ).rejects.toMatchObject({ cause: refusal('progress_leaf_current_ledger') });
  });

  it('cannot move the row to another node', async () => {
    await expect(
      asApp(sql`update progress_leaf_current set wbs_node_id = ${LEAVES.concrete.id}
        where wbs_node_id = ${node}`),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});

describe('configuration', () => {
  it('refuses a method whose step weights do not add up', async () => {
    await expect(
      admin(
        `insert into progress_method_step
           (tenant_id, project_id, wbs_node_id, ordinal, name_en, weight_bp)
         values ($1, $2, $3, 3, 'Extra', 1)`,
        [TENANT, PROJECT, LEAVES.steps.id],
      ),
    ).rejects.toMatchObject(refusal('progress_method_step_sum'));
  });
});

describe('weight sets', () => {
  const draft = randomUUID();
  const active = randomUUID();

  const addWeight = (set: string, node: string) =>
    admin(
      `insert into progress_weight
         (tenant_id, project_id, weight_set_id, wbs_node_id, parent_node_id, weight_bp)
       values ($1, $2, $3, $4, $5, 5000)`,
      [TENANT, PROJECT, set, node, ROOT_NODE],
    );

  beforeAll(async () => {
    for (const [id, version] of [
      [active, 1],
      [draft, 2],
    ] as const) {
      await admin(
        `insert into progress_weight_set
           (id, tenant_id, project_id, version_no, basis, created_by)
         values ($1, $2, $3, $4, 'equal', $5)`,
        [id, TENANT, PROJECT, version, PEOPLE.manager.userId],
      );
    }
    await addWeight(active, LEAVES.concrete.id);
    await addWeight(draft, LEAVES.steps.id);
    await admin(`update progress_weight_set set status = 'active' where id = $1`, [active]);
  });

  it.each([
    `update progress_weight_set set basis = 'manual' where id = $1`,
    `update progress_weight_set set status = 'draft' where id = $1`,
    `delete from progress_weight_set where id = $1`,
    `update progress_weight set weight_bp = 1 where weight_set_id = $1`,
    `delete from progress_weight where weight_set_id = $1`,
  ])('an active set is frozen: %s', async (statement) => {
    await expect(admin(statement, [active])).rejects.toMatchObject(
      refusal('progress_weight_set_frozen'),
    );
  });

  it('takes no new weight, neither inserted nor moved from a draft', async () => {
    await expect(addWeight(active, LEAVES.subcontracted.id)).rejects.toMatchObject(
      refusal('progress_weight_set_frozen'),
    );
    await expect(
      admin('update progress_weight set weight_set_id = $1 where weight_set_id = $2', [
        active,
        draft,
      ]),
    ).rejects.toMatchObject(refusal('progress_weight_set_frozen'));
  });

  it('may only be superseded afterwards', async () => {
    await admin(`update progress_weight_set set status = 'superseded' where id = $1`, [active]);
  });
});
