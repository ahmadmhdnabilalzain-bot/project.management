import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import {
  type ActorContext,
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  joinContract,
  leaveContract,
  publishTemplate,
  scopeFor,
  seedWorld,
  stepAt,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/**
 * Row-level security of the three record classes (ADR-0005 Amendments 2 and 4). Each class test
 * has a MUTATION twin: it removes (or widens) the policy inside a transaction that is rolled back
 * and shows the leak the policy prevents, so a policy that silently stopped working fails a test.
 */
let postgres: WorkflowPostgres;
let harness: Harness;

const TEMPLATE = 'wf.rls';
const record = { wsh: randomUUID(), grt: randomUUID(), con: randomUUID() };
const instance: Record<'wsh' | 'grt' | 'con', string> = { wsh: '', grt: '', con: '' };

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(harness, TEMPLATE, definition(serial(step('review'))));
  harness.candidates.set('review', [actor.reviewer]);

  harness.module.register(record.grt, { recordClass: 'grt', contractId: null });
  harness.module.register(record.con, { recordClass: 'con', contractId: IDS.contract });
  // GRT: the author's and the consultant's organisations hold a grant. The client does not.
  await grant(postgres, 'submittal', record.grt, IDS.orgContractor);
  await grant(postgres, 'submittal', record.grt, IDS.orgConsultant);
  // CON: the contractor and the consultant are on the contract. The client is a project participant but not on it.
  await joinContract(postgres, IDS.participantContractor);
  await joinContract(postgres, IDS.participantConsultant);

  for (const recordClass of ['wsh', 'grt', 'con'] as const) {
    const { state } = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: record[recordClass] },
        templateKey: TEMPLATE,
        factsPublic: {},
      }),
    );
    instance[recordClass] = state.id;
    harness.clock.at = new Date(harness.clock.at.getTime() + 1000);
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: state.id,
        stepId: stepAt(state, 0).id,
        outcome: 'approved',
      }),
    );
  }
});

afterAll(async () => {
  await postgres.stop();
});

const ids = async (
  who: ActorContext,
  relation: string,
  overrides: { projectId?: string; tenantId?: string } = {},
): Promise<string[]> => {
  const scope = scopeFor(who, overrides.projectId, overrides.tenantId);
  const result = await harness.database.withScope(scope, (tx) =>
    tx.execute<{ id: string }>(sql`select id from ${sql.identifier(relation)}`),
  );
  return result.rows.map((row) => row.id);
};

const instanceIdsSeenBy = async (
  who: ActorContext,
  overrides: { projectId?: string; tenantId?: string } = {},
) =>
  (await ids(who, 'workflow_instance_all', overrides))
    .filter((id) => Object.values(instance).includes(id))
    .sort();

const expectedIds = (...classes: ('wsh' | 'grt' | 'con')[]) =>
  classes.map((c) => instance[c]).sort();

/** Runs `query` as pm_app under `who`'s scope inside a transaction that is always rolled back, after `mutate` changed the catalogue. */
async function asAppAfter(
  mutate: string | null,
  who: ActorContext,
  query: string,
): Promise<number> {
  const client = await postgres.adminPool.connect();
  try {
    await client.query('begin');
    if (mutate !== null) {
      await client.query(mutate);
    }
    await client.query('set local role pm_app');
    const scope = scopeFor(who);
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true), set_config('app.party_org_id', $3, true), set_config('app.participant_id', $4, true)`,
      [scope.tenantId, scope.projectId, scope.partyOrgId, scope.participantId],
    );
    const result = await client.query(query);
    return result.rows.length;
  } finally {
    await client.query('rollback');
    client.release();
  }
}

describe('WSH: visible to the whole project, nothing else', () => {
  it('shows a WSH instance to every organisation on the project', async () => {
    for (const who of [actor.author, actor.reviewer, actor.client]) {
      expect(await instanceIdsSeenBy(who)).toEqual(expect.arrayContaining([instance.wsh]));
    }
  });

  it('hides every instance from another project of the same tenant and from another tenant', async () => {
    expect(await instanceIdsSeenBy(actor.author, { projectId: IDS.projectA2 })).toEqual([]);
    expect(
      await instanceIdsSeenBy(actor.author, { projectId: IDS.projectB1, tenantId: IDS.tenantB }),
    ).toEqual([]);
  });

  it('mutation: widening tenant_project_scope to true leaks other projects', async () => {
    const other = { ...actor.author };
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query(
        `alter policy tenant_project_scope on workflow_instance using (true) with check (true)`,
      );
      await client.query('set local role pm_app');
      const scope = scopeFor(other, IDS.projectA2);
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
        [scope.tenantId, scope.projectId],
      );
      const leaked = await client.query(`select id from workflow_instance`);
      expect(leaked.rows.length).toBeGreaterThan(0);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});

describe('GRT: visible to organisations holding a grant on the record', () => {
  it('shows the instance, its steps and its decisions to a granted organisation only', async () => {
    expect(await instanceIdsSeenBy(actor.reviewer)).toEqual(expect.arrayContaining([instance.grt]));
    expect(await instanceIdsSeenBy(actor.client)).not.toContain(instance.grt);
    const steps = await ids(actor.client, 'workflow_step_all');
    const clientSteps = await postgres.adminPool.query<{ id: string }>(
      `select id from grt_workflow_step where instance_id = $1`,
      [instance.grt],
    );
    expect(steps.filter((id) => clientSteps.rows.some((row) => row.id === id))).toEqual([]);
    const decisions = await ids(actor.client, 'workflow_decision_all');
    const grtDecisions = await postgres.adminPool.query<{ id: string }>(
      `select id from grt_workflow_decision where instance_id = $1`,
      [instance.grt],
    );
    expect(decisions.filter((id) => grtDecisions.rows.some((row) => row.id === id))).toEqual([]);
  });

  it('loses sight the moment the grant is withdrawn', async () => {
    await postgres.adminPool.query(
      `delete from record_party_grant where record_id = $1 and org_id = $2`,
      [record.grt, IDS.orgConsultant],
    );
    try {
      expect(await instanceIdsSeenBy(actor.reviewer)).not.toContain(instance.grt);
    } finally {
      await grant(postgres, 'submittal', record.grt, IDS.orgConsultant);
    }
  });

  it('hides the instance, its steps, decisions and grants from an organisation removed from the project', async () => {
    const tables = [
      'grt_workflow_instance',
      'grt_workflow_step',
      'grt_workflow_decision',
      'record_party_grant',
    ];
    const seen = () =>
      Promise.all(
        tables.map(async (table) => {
          const result = await harness.database.withScope(scopeFor(actor.reviewer), (tx) =>
            tx.execute(sql`select 1 from ${sql.identifier(table)}`),
          );
          return result.rows.length;
        }),
      );
    const setStatus = (status: string) =>
      postgres.adminPool.query(`update participants set status = $1 where organisation_id = $2`, [
        status,
        IDS.orgConsultant,
      ]);
    for (const count of await seen()) {
      expect(count).toBeGreaterThan(0);
    }
    await setStatus('removed');
    try {
      expect(await seen()).toEqual([0, 0, 0, 0]);
    } finally {
      await setStatus('active');
    }
  });

  it.each(['grt_workflow_instance', 'grt_workflow_step', 'grt_workflow_decision'])(
    'mutation: replacing the grt_record_grant predicate with true on %s makes the client see the row',
    async (table) => {
      const query = `select id from ${table}`;
      expect(await asAppAfter(null, actor.client, query)).toBe(0);
      expect(
        await asAppAfter(
          `alter policy grt_record_grant on ${table} using (true)`,
          actor.client,
          query,
        ),
      ).toBeGreaterThan(0);
    },
  );

  it('refuses a write into a GRT table for an organisation without a grant', async () => {
    await expect(
      harness.database.withScope(scopeFor(actor.client), (tx) =>
        tx.execute(sql`
          insert into grt_workflow_instance (id, tenant_id, project_id, record_type, record_id, template_key, template_version, submitter_id, submitter_organisation_id, submitter_ids)
          values (${randomUUID()}, ${IDS.tenantA}, ${IDS.projectA1}, 'submittal', ${record.grt}, ${TEMPLATE}, 1, ${IDS.userClient}, ${IDS.orgClient}, ${JSON.stringify([IDS.userClient])}::jsonb)
        `),
      ),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(/row-level security/));
  });
});

describe('CON: visible only to participants of the contract', () => {
  it('shows the instance to contract parties and hides it, with its steps and decisions, from a non-party', async () => {
    expect(await instanceIdsSeenBy(actor.reviewer)).toEqual(expect.arrayContaining([instance.con]));
    expect(await instanceIdsSeenBy(actor.author)).toEqual(expect.arrayContaining([instance.con]));
    expect(await instanceIdsSeenBy(actor.client)).not.toContain(instance.con);
    const stepRows = await postgres.adminPool.query<{ id: string }>(
      `select id from con_workflow_step where instance_id = $1`,
      [instance.con],
    );
    const seen = await ids(actor.client, 'workflow_step_all');
    expect(seen.filter((id) => stepRows.rows.some((row) => row.id === id))).toEqual([]);
  });

  it('shows the client the same set as before for a WSH instance (the site status stays project-visible)', async () => {
    expect(await instanceIdsSeenBy(actor.client)).toEqual(expectedIds('wsh'));
  });

  it('loses sight when the participant leaves the contract', async () => {
    await leaveContract(postgres, IDS.participantConsultant);
    try {
      expect(await instanceIdsSeenBy(actor.reviewer)).not.toContain(instance.con);
    } finally {
      await joinContract(postgres, IDS.participantConsultant);
    }
  });

  it.each(['con_workflow_instance', 'con_workflow_step', 'con_workflow_decision'])(
    'mutation: replacing the con_contract_party predicate with true on %s makes the client see the row',
    async (table) => {
      const query = `select id from ${table}`;
      expect(await asAppAfter(null, actor.client, query)).toBe(0);
      expect(
        await asAppAfter(
          `alter policy con_contract_party on ${table} using (true)`,
          actor.client,
          query,
        ),
      ).toBeGreaterThan(0);
    },
  );

  it('never lets a CON instance start for a participant who is not on the contract', async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'con', contractId: IDS.contract });
    await expect(
      inScope(harness, actor.client, (tx) =>
        harness.engine.submit(tx, {
          actor: actor.client,
          record: { type: 'submittal', id: recordId },
          templateKey: TEMPLATE,
          factsPublic: {},
        }),
      ),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(/row-level security/));
  });
});

describe('PRV: a work item is private to its owner organisation', () => {
  const workItemsSeenBy = async (who: ActorContext) => (await ids(who, 'work_item_all')).length;

  it('shows the reviewer organisation its items and nobody else', async () => {
    expect(await workItemsSeenBy(actor.reviewer)).toBeGreaterThanOrEqual(2);
    expect(await workItemsSeenBy(actor.author)).toBe(0);
    expect(await workItemsSeenBy(actor.client)).toBe(0);
  });

  it.each(['removed', 'invited'])(
    'shows a %s party no CON instance or work item, although it is still on the contract',
    async (status) => {
      // An open instance with a deadline, so that "sees no timer" is not true of an empty table.
      const recordId = randomUUID();
      harness.module.register(recordId, { recordClass: 'con', contractId: IDS.contract });
      const { state } = await inScope(harness, actor.author, (tx) =>
        harness.engine.submit(tx, {
          actor: actor.author,
          record: { type: 'submittal', id: recordId },
          templateKey: TEMPLATE,
          factsPublic: {},
        }),
      );
      await postgres.adminPool.query(
        `insert into con_workflow_timer (id, tenant_id, project_id, contract_id, instance_id, step_id, kind, level, fire_at, status, party_org_id, participant_id)
         select gen_random_uuid(), s.tenant_id, s.project_id, s.contract_id, s.instance_id, s.id, 'breach', 0, now() + interval '1 day', 'pending', $2, $3
           from con_workflow_step s where s.instance_id = $1 limit 1
         on conflict do nothing`,
        [state.id, IDS.orgConsultant, IDS.participantConsultant],
      );
      const timersSeen = async (): Promise<number> =>
        (
          await harness.database.withScope(scopeFor(actor.reviewer), (tx) =>
            tx.execute(sql`select 1 from con_workflow_timer where instance_id = ${state.id}`),
          )
        ).rows.length;
      expect(await timersSeen()).toBeGreaterThan(0);
      const rowsOfDecidedInstance = async (table: string): Promise<number> =>
        (
          await harness.database.withScope(scopeFor(actor.reviewer), (tx) =>
            tx.execute(
              sql`select 1 from ${sql.identifier(table)} where instance_id = ${instance.con}`,
            ),
          )
        ).rows.length;
      expect(await rowsOfDecidedInstance('con_workflow_step')).toBeGreaterThan(0);
      expect(await rowsOfDecidedInstance('con_workflow_decision')).toBeGreaterThan(0);
      await postgres.adminPool.query(`update participants set status = $1 where id = $2`, [
        status,
        IDS.participantConsultant,
      ]);
      try {
        expect(await instanceIdsSeenBy(actor.reviewer)).not.toContain(instance.con);
        const items = await harness.database.withScope(scopeFor(actor.reviewer), (tx) =>
          tx.execute(sql`select 1 from con_work_item`),
        );
        expect(items.rows).toEqual([]);
        expect(await timersSeen()).toBe(0);
        expect(await rowsOfDecidedInstance('con_workflow_step')).toBe(0);
        expect(await rowsOfDecidedInstance('con_workflow_decision')).toBe(0);
      } finally {
        await postgres.adminPool.query(`update participants set status = 'active' where id = $1`, [
          IDS.participantConsultant,
        ]);
      }
      expect(await instanceIdsSeenBy(actor.reviewer)).toContain(instance.con);
    },
  );

  it('lets a suspended party read a CON instance and not change it, unless a system job writes', async () => {
    // The seeded instances are decided and so immutable: this one stays open.
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'con', contractId: IDS.contract });
    const { state } = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: recordId },
        templateKey: TEMPLATE,
        factsPublic: {},
      }),
    );
    const touch = (systemWriter?: string): Promise<number> =>
      harness.database.withScope(scopeFor(actor.reviewer), async (tx) => {
        if (systemWriter !== undefined) {
          await tx.execute(sql`select set_config('app.system_writer', ${systemWriter}, true)`);
        }
        const rows = await tx.execute(
          sql`update con_workflow_instance set row_version = row_version where id = ${state.id} returning 1`,
        );
        return rows.rows.length;
      });
    const setStatus = (status: string): Promise<unknown> =>
      postgres.adminPool.query(`update participants set status = $1 where id = $2`, [
        status,
        IDS.participantConsultant,
      ]);
    await expect(touch()).resolves.toBe(1);
    await setStatus('suspended');
    try {
      expect(await instanceIdsSeenBy(actor.reviewer)).toContain(instance.con);
      // Still reads the open one, but may not write it.
      await expect(touch()).rejects.toMatchObject({ cause: { code: '42501' } });
      await expect(touch('workflow_timer')).resolves.toBe(1);
      await expect(touch('anything_else')).rejects.toMatchObject({ cause: { code: '42501' } });
    } finally {
      await setStatus('active');
    }
  });

  it('lets a suspended party write no CON step and no decision', async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'con', contractId: IDS.contract });
    const { state } = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: recordId },
        templateKey: TEMPLATE,
        factsPublic: {},
      }),
    );
    const touchStep = sql`update con_workflow_step set status = status where instance_id = ${state.id}`;
    const decide = sql`insert into con_workflow_decision (tenant_id, project_id, contract_id, instance_id, step_id, step_key, cycle, actor_id, outcome, decided_at)
      select tenant_id, project_id, contract_id, instance_id, id, step_key, 1, ${IDS.userReviewer}, 'approved', now()
        from con_workflow_step where instance_id = ${state.id}`;
    const run = (statement: SQL) =>
      harness.database.withScope(scopeFor(actor.reviewer), (tx) => tx.execute(statement));
    const setStatus = (status: string): Promise<unknown> =>
      postgres.adminPool.query(`update participants set status = $1 where id = $2`, [
        status,
        IDS.participantConsultant,
      ]);
    await setStatus('suspended');
    try {
      for (const statement of [touchStep, decide]) {
        await expect(run(statement)).rejects.toHaveProperty(
          'cause.message',
          expect.stringMatching(/row-level security/),
        );
      }
    } finally {
      await setStatus('active');
    }
    await expect(run(touchStep)).resolves.toBeDefined();
  });

  it('keeps the CON work item to a contract party that owns it', async () => {
    const own = await harness.database.withScope(scopeFor(actor.reviewer), (tx) =>
      tx.execute<{ n: string }>(sql`select count(*) as n from con_work_item`),
    );
    expect(Number(own.rows[0]?.n)).toBeGreaterThanOrEqual(1);
    // Owner organisation but not on the contract: nothing.
    await leaveContract(postgres, IDS.participantConsultant);
    try {
      const rows = await harness.database.withScope(scopeFor(actor.reviewer), (tx) =>
        tx.execute<{ n: string }>(sql`select count(*) as n from con_work_item`),
      );
      expect(rows.rows[0]?.n).toBe('0');
    } finally {
      await joinContract(postgres, IDS.participantConsultant);
    }
  });

  it("mutation: replacing the prv_owner_org predicate with true on work_item shows the reviewer's items to the author", async () => {
    const query = 'select id from work_item';
    expect(await asAppAfter(null, actor.author, query)).toBe(0);
    expect(
      await asAppAfter('alter policy prv_owner_org on work_item using (true)', actor.author, query),
    ).toBeGreaterThan(0);
  });

  it('mutation: replacing the con_contract_party predicate with true on con_work_item shows the item to a non-party', async () => {
    const query = 'select id from con_work_item';
    expect(await asAppAfter(null, actor.client, query)).toBe(0);
    expect(
      await asAppAfter(
        'alter policy con_contract_party on con_work_item using (true)',
        actor.client,
        query,
      ),
    ).toBeGreaterThan(0);
  });
});
