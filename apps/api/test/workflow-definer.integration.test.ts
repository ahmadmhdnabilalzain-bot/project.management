import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { markSystemWriter } from '../src/platform/grants/system-writer.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  joinContract,
  leaveContract,
  publishTemplate,
  scopeFor,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/**
 * The two work-item SECURITY DEFINER functions (leader ruling R10) and what the runtime role
 * cannot do directly: each property has a test that fails if the function or the grant changes.
 */
let postgres: WorkflowPostgres;
let harness: Harness;

const TEMPLATE = 'wf.security';
const OPEN = 'workflow_work_item_open';
const CLOSE = 'workflow_work_item_close';
const DENIED = /permission denied/;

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

/** An open step the functions can be asked about, holding no item yet. */
interface Bare {
  readonly stepId: string;
  readonly instanceId: string;
  readonly recordId: string;
}

async function bareStep(
  recordClass: 'wsh' | 'con' = 'wsh',
  projectId: string = IDS.projectA1,
): Promise<Bare> {
  const recordId = randomUUID();
  harness.module.register(recordId, {
    recordClass,
    contractId: recordClass === 'con' ? IDS.contract : null,
  });
  harness.candidates.set('review', []);
  const { state } = await inScope(
    harness,
    actor.author,
    (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: recordId },
        templateKey: TEMPLATE,
        factsPublic: {},
      }),
    projectId,
  );
  harness.candidates.set('review', [actor.reviewer]);
  const [step] = state.steps;
  if (step === undefined) throw new Error('The instance has no step.');
  // It started for nobody, so it holds no item; opened here, as a reassignment would open it.
  const table = recordClass === 'con' ? 'con_workflow_step' : 'workflow_step';
  await admin(`update ${table} set status = 'open', opened_at = now() where id = $1`, [step.id]);
  return { stepId: step.id, instanceId: state.id, recordId };
}

/** A CON step made while its submitter is a party, and left as the test found the contract. */
async function bareContractStep(): Promise<Bare> {
  await joinContract(postgres, IDS.participantContractor);
  try {
    return await bareStep('con');
  } finally {
    await leaveContract(postgres, IDS.participantContractor);
  }
}

/**
 * A company with seated people cannot become record only, so its seats are set aside for that case
 * and put back by the returned function.
 */
async function withoutSeats(change: string): Promise<() => Promise<unknown>> {
  if (!change.includes('record_only')) return () => Promise.resolve();
  const seats = await admin<{ user_id: string; project_id: string; participant_id: string }>(
    `delete from project_members m using participants p
      where p.id = m.participant_id and p.organisation_id = $1
      returning m.user_id, m.project_id, m.participant_id`,
    [IDS.orgConsultant],
  );
  return async () => {
    for (const seat of seats) {
      await admin(
        `insert into project_members (tenant_id, project_id, user_id, participant_id)
         values ($1, $2, $3, $4)`,
        [IDS.tenantA, seat.project_id, seat.user_id, seat.participant_id],
      );
    }
  };
}

/** Without `at` the ids name nothing: for a call that is refused before the step is looked at. */
const openItem = (
  recordClass: string,
  contractId: string | null,
  at: Bare = { stepId: randomUUID(), instanceId: randomUUID(), recordId: randomUUID() },
  owner: { org: string; user: string } = { org: IDS.orgConsultant, user: IDS.userReviewer },
) =>
  sql`select ${sql.identifier(OPEN)}(${recordClass}, ${at.instanceId}::uuid, ${at.stepId}::uuid, 'review', 'submittal', ${at.recordId}::uuid, ${contractId}::uuid, ${owner.org}::uuid, ${owner.user}::uuid, null)`;

describe('the work-item functions', () => {
  // The organisation still takes part through another appointment, so only the contract check refuses.
  it('refuse a CON item once the appointment on the contract has ended', async () => {
    const at = await bareContractStep();
    await joinContract(postgres, IDS.participantConsultant);
    const open = () =>
      harness.database.withScope(scopeFor(actor.reviewer), (tx) =>
        tx.execute(openItem('con', IDS.contract, at)),
      );
    await expect(open()).resolves.toBeDefined();
    await admin(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, 'supervision_consultant', 'active')`,
      [IDS.tenantA, IDS.projectA1, IDS.orgConsultant],
    );
    const setStatus = (value: string) =>
      admin(`update participants set status = $1 where id = $2`, [
        value,
        IDS.participantConsultant,
      ]);
    await setStatus('removed');
    try {
      await expect(open()).rejects.toHaveProperty(
        'cause.message',
        expect.stringMatching(/no access to open the work item of step/),
      );
    } finally {
      await setStatus('active');
      await admin(
        `delete from participants where organisation_id = $1 and party_type = 'supervision_consultant'`,
        [IDS.orgConsultant],
      );
    }
  });

  // The organisation stays active through another appointment: only the contract's own one counts.
  it('tell the tick NO_ACCESS for a contract its party is not on, to open or to close', async () => {
    await leaveContract(postgres, IDS.participantConsultant);
    await joinContract(postgres, IDS.participantConsultant);
    const at = await bareContractStep();
    const { stepId } = at;
    await harness.database.withScope(scopeFor(actor.reviewer), (tx) =>
      tx.execute(openItem('con', IDS.contract, at)),
    );
    await leaveContract(postgres, IDS.participantConsultant);
    const asTick = (statement: SQL) =>
      harness.database.withScope(scopeFor(actor.reviewer), async (tx) => {
        await markSystemWriter(tx, 'workflow_timer');
        return tx.execute(statement);
      });
    try {
      for (const statement of [
        openItem('con', IDS.contract, at),
        sql`select ${sql.identifier(CLOSE)}(${stepId}::uuid, 'closed')`,
      ]) {
        await expect(asTick(statement)).rejects.toHaveProperty('cause.code', 'WF001');
      }
    } finally {
      await joinContract(postgres, IDS.participantConsultant);
      await leaveContract(postgres, IDS.participantConsultant);
    }
  });

  it.each([
    ['suspended', `status = 'suspended'`, false],
    ['removed', `status = 'removed'`, true],
    ['soft-deleted', `deleted_at = now()`, true],
    ['record-only', `access_mode = 'record_only', party_type = 'domestic_subcontractor'`, true],
  ])(
    'name the item when the appointment on the contract is %s',
    async (_name, change, tickRefused) => {
      await leaveContract(postgres, IDS.participantConsultant);
      await joinContract(postgres, IDS.participantConsultant);
      const run = (statement: SQL, asTick = false) =>
        harness.database.withScope(scopeFor(actor.reviewer), async (tx) => {
          if (asTick) {
            await markSystemWriter(tx, 'workflow_timer');
          }
          return tx.execute(statement);
        });
      const noAccess = (verb: string): unknown =>
        expect.stringMatching(new RegExp(`no access to ${verb} the work item of step`));
      const at = await bareContractStep();
      const { stepId } = at;
      const close = sql`select ${sql.identifier(CLOSE)}(${stepId}::uuid, 'closed')`;
      await run(openItem('con', IDS.contract, at));
      await admin(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
         values ($1, $2, $3, 'supervision_consultant', 'active')`,
        [IDS.tenantA, IDS.projectA1, IDS.orgConsultant],
      );
      const set = (assignment: string) =>
        admin(`update participants set ${assignment} where id = $1`, [IDS.participantConsultant]);
      const reseat = await withoutSeats(change);
      try {
        await set(change);
        await expect(run(openItem('con', IDS.contract))).rejects.toHaveProperty(
          'cause.message',
          noAccess('open'),
        );
        await expect(run(close)).rejects.toHaveProperty('cause.code', 'WF001');
        // A suspended party's timer still runs; every other state refuses the tick too.
        if (tickRefused) {
          await expect(run(openItem('con', IDS.contract), true)).rejects.toHaveProperty(
            'cause.message',
            noAccess('open'),
          );
          await expect(run(close, true)).rejects.toHaveProperty('cause.message', noAccess('close'));
        } else {
          // Another step: this one holds the person's open item already.
          const other = await bareContractStep();
          await expect(run(openItem('con', IDS.contract, other), true)).resolves.toBeDefined();
          await expect(run(close, true)).resolves.toBeDefined();
        }
      } finally {
        await set(
          `status = 'active', deleted_at = null, access_mode = 'user', party_type = 'main_contractor'`,
        );
        await admin(
          `delete from participants where organisation_id = $1 and party_type = 'supervision_consultant'`,
          [IDS.orgConsultant],
        );
        await reseat();
      }
    },
  );

  it.each([
    ['invited', `status = 'invited'`],
    ['suspended', `status = 'suspended'`],
    ['removed', `status = 'removed'`],
    ['soft-deleted', `deleted_at = now()`],
    ['record-only', `access_mode = 'record_only', party_type = 'domestic_subcontractor'`],
  ])('refuse to open or close for an organisation that is %s', async (_name, change) => {
    const set = (assignment: string) =>
      admin(`update participants set ${assignment} where organisation_id = $1`, [
        IDS.orgConsultant,
      ]);
    const attempt = (statement: ReturnType<typeof openItem>) =>
      harness.database.withScope(scopeFor(actor.reviewer), (tx) => tx.execute(statement));
    const reseat = await withoutSeats(change);
    await set(change);
    try {
      for (const statement of [
        openItem('wsh', null),
        sql`select ${sql.identifier(CLOSE)}(${randomUUID()}::uuid, 'closed')`,
      ]) {
        await expect(attempt(statement)).rejects.toMatchObject({ cause: { code: '42501' } });
      }
    } finally {
      await set(
        `status = 'active', deleted_at = null, access_mode = 'user', party_type = 'main_contractor'`,
      );
      await reseat();
    }
    const at = await bareStep();
    await expect(attempt(openItem('wsh', null, at))).resolves.toBeDefined();
  });

  it('are owned by the dedicated NOLOGIN role, pin their search_path, and run as the definer', async () => {
    const rows = await admin<{
      proname: string;
      owner: string;
      secdef: boolean;
      config: string[] | null;
      args: string[] | null;
    }>(
      `select p.proname, pg_get_userbyid(p.proowner) as owner, p.prosecdef as secdef, p.proconfig as config, p.proargnames as args
         from pg_proc p where p.proname in ($1, $2) order by p.proname`,
      [OPEN, CLOSE],
    );
    expect(rows.map((row) => row.proname)).toEqual([CLOSE, OPEN]);
    for (const row of rows) {
      expect(row.owner).toBe('pm_workflow_definer');
      expect(row.secdef).toBe(true);
      expect(row.config).toEqual(['search_path=pg_catalog, pg_temp']);
      // No tenant or project argument: both come from the transaction (R10).
      expect((row.args ?? []).some((name) => /tenant|project/i.test(name))).toBe(false);
    }
    const role = await admin<{ rolcanlogin: boolean; rolsuper: boolean; rolbypassrls: boolean }>(
      `select rolcanlogin, rolsuper, rolbypassrls from pg_roles where rolname = 'pm_workflow_definer'`,
    );
    expect(role).toEqual([{ rolcanlogin: false, rolsuper: false, rolbypassrls: false }]);
  });

  it('are executable by pm_app only', async () => {
    const rows = await admin<{
      proname: string;
      app: boolean;
      pub: boolean;
      timer: boolean;
      relay: boolean;
    }>(
      `select proname,
              has_function_privilege('pm_app', oid, 'execute') as app,
              has_function_privilege('public', oid, 'execute') as pub,
              has_function_privilege('pm_timer', oid, 'execute') as timer,
              has_function_privilege('pm_relay', oid, 'execute') as relay
         from pg_proc where proname in ($1, $2)`,
      [OPEN, CLOSE],
    );
    for (const row of rows) {
      expect(row).toMatchObject({ app: true, pub: false, timer: false, relay: false });
    }
  });

  it('refuse to run when the transaction has no project bound', async () => {
    await expect(
      harness.database.withTenant(IDS.tenantA, (tx) => tx.execute(openItem('wsh', null))),
    ).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/needs a bound tenant and project/),
    );
    await expect(
      harness.database.withTenant(IDS.tenantA, (tx) =>
        tx.execute(sql`select ${sql.identifier(CLOSE)}(${randomUUID()}::uuid, 'closed')`),
      ),
    ).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/needs a bound tenant and project/),
    );
  });

  it('refuse a contract id on a non-CON item, and a CON item without one', async () => {
    const who = scopeFor(actor.author);
    await expect(
      harness.database.withScope(who, (tx) => tx.execute(openItem('wsh', IDS.contract))),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(/belongs to CON items/));
    await expect(
      harness.database.withScope(who, (tx) => tx.execute(openItem('con', null))),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(/belongs to CON items/));
    await expect(
      harness.database.withScope(who, (tx) => tx.execute(openItem('xyz', null))),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(/unknown instance class/));
  });

  it('refuse a CON item for a caller who is not a party to the contract, and accept a party', async () => {
    await expect(
      harness.database.withScope(scopeFor(actor.client), (tx) =>
        tx.execute(openItem('con', IDS.contract)),
      ),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(/not a party to the contract/));
    const at = await bareContractStep();
    await joinContract(postgres, IDS.participantContractor);
    try {
      await harness.database.withScope(scopeFor(actor.author), (tx) =>
        tx.execute(openItem('con', IDS.contract, at)),
      );
    } finally {
      await admin(`delete from con_work_item where contract_id = $1`, [IDS.contract]);
      await leaveContract(postgres, IDS.participantContractor);
    }
  });

  it('only ever write into the transaction tenant and project, whatever the caller passes', async () => {
    const at = await bareStep('wsh', IDS.projectA2);
    const { stepId } = at;
    await harness.database.withScope(scopeFor(actor.author, IDS.projectA2), (tx) =>
      tx.execute(openItem('wsh', null, at)),
    );
    const rows = await admin<{ tenant_id: string; project_id: string }>(
      `select tenant_id, project_id from work_item where step_id = $1`,
      [stepId],
    );
    expect(rows).toEqual([{ tenant_id: IDS.tenantA, project_id: IDS.projectA2 }]);

    // A caller bound to project A1 cannot close an item of project A2, even knowing its step id.
    const closedFromElsewhere = await harness.database.withScope(
      scopeFor(actor.author, IDS.projectA1),
      (tx) =>
        tx.execute<{ closed: number }>(
          sql`select ${sql.identifier(CLOSE)}(${stepId}::uuid, 'closed') as closed`,
        ),
    );
    expect(Number(closedFromElsewhere.rows[0]?.closed)).toBe(0);
    const closedFromHere = await harness.database.withScope(
      scopeFor(actor.author, IDS.projectA2),
      (tx) =>
        tx.execute<{ closed: number }>(
          sql`select ${sql.identifier(CLOSE)}(${stepId}::uuid, 'closed') as closed`,
        ),
    );
    expect(Number(closedFromHere.rows[0]?.closed)).toBe(1);
  });

  it('close only to closed or cancelled, and a CON item only for a contract party', async () => {
    await expect(
      harness.database.withScope(scopeFor(actor.author), (tx) =>
        tx.execute(sql`select ${sql.identifier(CLOSE)}(${randomUUID()}::uuid, 'open')`),
      ),
    ).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/closes as closed or cancelled/),
    );

    const at = await bareContractStep();
    const { stepId } = at;
    await joinContract(postgres, IDS.participantContractor);
    await harness.database.withScope(scopeFor(actor.author), (tx) =>
      tx.execute(openItem('con', IDS.contract, at)),
    );
    await leaveContract(postgres, IDS.participantContractor);
    try {
      const closed = await harness.database.withScope(scopeFor(actor.client), (tx) =>
        tx.execute<{ closed: number }>(
          sql`select ${sql.identifier(CLOSE)}(${stepId}::uuid, 'closed') as closed`,
        ),
      );
      expect(Number(closed.rows[0]?.closed)).toBe(0);
    } finally {
      await admin(`delete from con_work_item where step_id = $1`, [stepId]);
    }
  });
});

describe('what the runtime role cannot do directly', () => {
  const asApp =
    (who = actor.author) =>
    (query: ReturnType<typeof sql>) =>
      harness.database.withScope(scopeFor(who), (tx) => tx.execute(query));

  it('cannot insert, update or delete a work item, so a private item is writable only through the functions', async () => {
    const run = asApp();
    await expect(
      run(
        sql`insert into work_item (tenant_id, project_id, owner_org_id, owner_user_id, instance_class, instance_id, step_id, step_key, record_type, record_id) values (${IDS.tenantA}, ${IDS.projectA1}, ${IDS.orgConsultant}, ${IDS.userReviewer}, 'wsh', ${randomUUID()}, ${randomUUID()}, 'review', 'submittal', ${randomUUID()})`,
      ),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(DENIED));
    await expect(run(sql`update work_item set status = 'closed'`)).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(DENIED),
    );
    await expect(run(sql`delete from work_item`)).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(DENIED),
    );
    await expect(
      run(sql`insert into con_work_item (tenant_id) values (${IDS.tenantA})`),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(DENIED));
  });

  it('cannot write the membership tables the class policies read', async () => {
    const run = asApp();
    await expect(
      run(
        sql`insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id) values (${IDS.tenantA}, ${IDS.projectA1}, 'submittal', ${randomUUID()}, ${IDS.orgClient}, 'originator', ${IDS.orgClient})`,
      ),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(DENIED));
    await expect(
      run(
        sql`insert into contract_party (tenant_id, project_id, contract_id, participant_id) values (${IDS.tenantA}, ${IDS.projectA1}, ${IDS.contract}, ${IDS.participantClient})`,
      ),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(DENIED));
  });

  it('cannot delete an instance, step, timer or template, nor rewrite an identity or scope column', async () => {
    const run = asApp();
    for (const table of [
      'workflow_instance',
      'grt_workflow_instance',
      'con_workflow_instance',
      'workflow_step',
      'grt_workflow_step',
      'con_workflow_step',
      'workflow_decision',
      'workflow_timer',
      'workflow_template_version',
    ]) {
      await expect(run(sql`delete from ${sql.identifier(table)}`), table).rejects.toHaveProperty(
        'cause.message',
        expect.stringMatching(DENIED),
      );
    }
    await expect(
      run(sql`update workflow_instance set tenant_id = tenant_id`),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(DENIED));
    await expect(
      run(sql`update workflow_instance set record_id = record_id`),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(DENIED));
    await expect(
      run(sql`update workflow_step set instance_id = instance_id`),
    ).rejects.toHaveProperty('cause.message', expect.stringMatching(DENIED));
    // A due date that moves later sets a step's timers again; what they are for never changes.
    await expect(run(sql`update workflow_timer set step_id = step_id`)).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(DENIED),
    );
  });
});
