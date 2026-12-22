import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import {
  actor,
  only,
  stepAt,
  createHarness,
  type Harness,
  IDS,
  inScope,
  joinContract,
  publishTemplate,
  seedWorld,
} from './support/workflow-harness.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';
import { findTableClassViolations } from './support/table-class-fitness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/**
 * The append-only tables, the integrity constraints and the RLS fitness check over the engine
 * tables. The definer functions are in workflow-definer.integration.test.ts.
 */
let postgres: WorkflowPostgres;
let harness: Harness;

const TEMPLATE = 'wf.security';

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(harness, TEMPLATE, definition(serial(step('review'))));
  harness.candidates.set('review', [actor.reviewer]);
});

afterAll(async () => {
  await postgres.stop();
});

const admin = async <T extends object = Record<string, unknown>>(
  query: string,
  params: unknown[] = [],
): Promise<T[]> => (await postgres.adminPool.query<T>(query, params)).rows;

describe('append-only tables', () => {
  let instanceId: string;

  beforeAll(async () => {
    const { state } = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: randomUUID() },
        templateKey: TEMPLATE,
        factsPublic: {},
      }),
    );
    instanceId = state.id;
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: state.id,
        stepId: stepAt(state, 0).id,
        outcome: 'approved',
      }),
    );
  });

  it.each(['workflow_template_version', 'workflow_decision'])(
    '%s refuses UPDATE, DELETE and TRUNCATE even for the superuser',
    async (table) => {
      await expect(postgres.adminPool.query(`update ${table} set id = id`)).rejects.toThrow(
        /append-only/,
      );
      await expect(postgres.adminPool.query(`delete from ${table}`)).rejects.toThrow(/append-only/);
      await expect(postgres.adminPool.query(`truncate ${table} cascade`)).rejects.toThrow(
        /append-only/,
      );
    },
  );

  it('keeps refusing when the session turns triggers off for itself (session_replication_role = replica)', async () => {
    const client = await postgres.adminPool.connect();
    try {
      await client.query(`set session_replication_role = replica`);
      await expect(client.query(`delete from workflow_decision`)).rejects.toThrow(/append-only/);
      await expect(
        client.query(`update workflow_template_version set version = version`),
      ).rejects.toThrow(/append-only/);
    } finally {
      await client.query(`reset session_replication_role`);
      client.release();
    }
    const kept = await admin<{ n: string }>(
      `select count(*) as n from workflow_decision where instance_id = $1`,
      [instanceId],
    );
    expect(kept[0]?.n).toBe('1');
  });

  it('refuses a second decision on one step at the database, whatever the application does', async () => {
    const row = only(
      await admin<{ id: string; step_key: string; cycle: number }>(
        `select id, step_key, cycle from workflow_decision where instance_id = $1`,
        [instanceId],
      ),
    );
    const step = only(
      await admin<{ id: string }>(`select id from workflow_step where instance_id = $1`, [
        instanceId,
      ]),
    );
    await expect(
      postgres.adminPool.query(
        `insert into workflow_decision (tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, actor_organisation_id, outcome, decided_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'approved', now())`,
        [
          IDS.tenantA,
          IDS.projectA1,
          instanceId,
          step.id,
          row.step_key,
          row.cycle,
          IDS.userReviewer,
          IDS.orgConsultant,
        ],
      ),
    ).rejects.toThrow(/workflow_decision_step_uq/);
  });

  it('refuses a deemed decision with an actor and a person decision without one', async () => {
    const step = only(
      await admin<{ id: string }>(`select id from workflow_step where instance_id = $1`, [
        instanceId,
      ]),
    );
    const insert = (actorId: string | null, outcome: string) =>
      postgres.adminPool.query(
        `insert into workflow_decision (id, tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, actor_organisation_id, outcome, decided_at)
         values ($1, $2, $3, $4, $5, 'review', 1, $6, $7, $8, now())`,
        [
          randomUUID(),
          IDS.tenantA,
          IDS.projectA1,
          instanceId,
          step.id,
          actorId,
          actorId === null ? null : IDS.orgConsultant,
          outcome,
        ],
      );
    await expect(insert(IDS.userReviewer, 'deemed_accepted')).rejects.toThrow(/system_iff_deemed/);
    await expect(insert(null, 'approved')).rejects.toThrow(/system_iff_deemed/);
  });
});

describe('signature events', () => {
  it('signs at most one decision: a replay on another step is refused by the database', async () => {
    const signature = randomUUID();
    const openStepOfNewInstance = async (): Promise<{ instanceId: string; stepId: string }> => {
      const { state } = await inScope(harness, actor.author, (tx) =>
        harness.engine.submit(tx, {
          actor: actor.author,
          record: { type: 'submittal', id: randomUUID() },
          templateKey: TEMPLATE,
          factsPublic: {},
        }),
      );
      return { instanceId: state.id, stepId: stepAt(state, 0).id };
    };
    const decide = (who: { instanceId: string; stepId: string }) =>
      postgres.adminPool.query(
        `insert into workflow_decision (tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, actor_organisation_id, outcome, signature_event_id, decided_at)
         values ($1, $2, $3, $4, 'review', 1, $5, $6, 'approved', $7, now())`,
        [
          IDS.tenantA,
          IDS.projectA1,
          who.instanceId,
          who.stepId,
          IDS.userReviewer,
          IDS.orgConsultant,
          signature,
        ],
      );
    await decide(await openStepOfNewInstance());
    await expect(decide(await openStepOfNewInstance())).rejects.toThrow(
      /workflow_decision_signature_uq/,
    );
  });
});

describe('integrity constraints', () => {
  it('refuses an instance whose template version does not exist', async () => {
    await expect(
      postgres.adminPool.query(
        `insert into workflow_instance (tenant_id, project_id, record_type, record_id, template_key, template_version, submitter_id, submitter_organisation_id, submitter_ids)
         values ($1, $2, 'submittal', $3, 'no.such', 1, $4, $5, jsonb_build_array($4::uuid))`,
        [IDS.tenantA, IDS.projectA1, randomUUID(), IDS.userAuthor, IDS.orgContractor],
      ),
    ).rejects.toThrow(/template_fk/);
  });

  it('refuses a child row whose class key differs from its instance (a CON step under another contract)', async () => {
    harness.module.register(IDS.contract, { recordClass: 'con', contractId: IDS.contract });
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'con', contractId: IDS.contract });
    await joinContract(postgres, IDS.participantContractor);
    await joinContract(postgres, IDS.participantConsultant);
    const { state } = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: recordId },
        templateKey: TEMPLATE,
        factsPublic: {},
      }),
    );
    await expect(
      postgres.adminPool.query(
        `insert into con_workflow_step (tenant_id, project_id, instance_id, step_key, stage_index, cycle, template_version, contract_id)
         values ($1, $2, $3, 'other', 9, 1, 1, $4)`,
        [IDS.tenantA, IDS.projectA1, state.id, randomUUID()],
      ),
    ).rejects.toThrow(/con_workflow_step_instance_fk/);
  });

  it('keeps commercial facts off every WSH and GRT table (R7): the column exists only on con_workflow_instance', async () => {
    const rows = await admin<{ table_name: string }>(
      `select table_name from information_schema.columns
        where table_schema = 'public' and column_name = 'facts_commercial' order by table_name`,
    );
    expect(rows).toEqual([{ table_name: 'con_workflow_instance' }]);
    const money = await admin<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns
        where table_schema = 'public' and (table_name like '%workflow%' or table_name like '%work_item')
          and column_name ~ '(amount|price|rate|value|total|net|cost|sum)'`,
    );
    expect(money).toEqual([]);
  });
});

describe('the RLS fitness function over the engine tables', () => {
  it('passes for the whole migrated schema, including the new class and role policies', async () => {
    expect(await findRlsViolations(postgres.adminPool, REVIEWED_RLS_OPTIONS)).toEqual([]);
  });

  it('passes the table-class rules of the scope platform: classified, one scope policy, named restrictive policy, no OR', async () => {
    expect(await findTableClassViolations(postgres.adminPool)).toEqual([]);
  });

  it('finds every engine policy to be role-bound, free of OR, and the class policies to be RESTRICTIVE', async () => {
    const policies = await admin<{
      tablename: string;
      policyname: string;
      permissive: string;
      roles: string[];
      qual: string | null;
      with_check: string | null;
    }>(
      `select tablename, policyname, permissive, roles::text[] as roles, qual, with_check from pg_policies
        where schemaname = 'public' and (tablename like '%workflow%' or tablename like '%work_item' or tablename in ('record_party_grant','contract_party'))`,
    );
    expect(policies.length).toBeGreaterThan(20);
    for (const policy of policies) {
      const text = `${policy.qual ?? ''} ${policy.with_check ?? ''}`;
      expect(text, `${policy.tablename}.${policy.policyname} has an OR`).not.toMatch(/\bOR\b/);
      if (policy.policyname.startsWith('class_')) {
        expect(policy.permissive).toBe('RESTRICTIVE');
        expect(policy.roles).toEqual(['pm_app']);
      }
      if (policy.tablename !== 'workflow_template_version') {
        expect(
          policy.roles,
          `${policy.tablename}.${policy.policyname} is not role-bound`,
        ).not.toContain('public');
      }
    }
  });

  it('every engine table is registered with its class', async () => {
    const { TABLE_CLASSES } = await import('../src/platform/database/table-classes.js');
    const live = await admin<{ relname: string }>(
      `select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and (relname like '%workflow%' or relname like '%work_item' or relname in ('record_party_grant','contract_party'))`,
    );
    expect(live.map((row) => row.relname).filter((name) => !(name in TABLE_CLASSES))).toEqual([]);
    expect(TABLE_CLASSES['con_workflow_instance']).toBe('CON');
    expect(TABLE_CLASSES['grt_workflow_instance']).toBe('GRT');
    expect(TABLE_CLASSES['work_item']).toBe('PRV');
  });
});
