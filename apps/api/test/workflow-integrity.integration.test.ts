/** The integrity rules of the workflow tables, on a migrated database as the application's role. */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  definition,
  group,
  serial,
  step,
} from '../src/modules/platform/workflow/domain/fixtures.js';
import {
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  joinContract,
  only,
  publishTemplate,
  scopeFor,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';
import {
  instanceWithTimer,
  publishSlaTemplate,
  type TIMER_TABLES,
} from './support/workflow-timers.js';

let postgres: WorkflowPostgres;
let harness: Harness;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishSlaTemplate(harness);
  await joinContract(postgres, IDS.participantContractor);
  await joinContract(postgres, IDS.participantConsultant);
});

afterAll(async () => {
  await postgres.stop();
});

type RecordClass = keyof typeof TIMER_TABLES;
const CLASSES = ['wsh', 'grt', 'con'] as const;
const PREFIX = { wsh: '', grt: 'grt_', con: 'con_' } as const;

interface Instance {
  readonly recordClass: RecordClass;
  readonly instanceId: string;
  readonly recordId: string;
  readonly stepId: string;
}

async function instance(recordClass: RecordClass): Promise<Instance> {
  const recordId = randomUUID();
  harness.module.register(recordId, {
    recordClass,
    contractId: recordClass === 'con' ? IDS.contract : null,
  });
  if (recordClass === 'grt') {
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
  }
  const { snapshot } = await instanceWithTimer(postgres, harness, recordClass, recordId);
  const [step] = snapshot.state.steps;
  if (step === undefined) throw new Error('The instance has no step.');
  return { recordClass, instanceId: snapshot.state.id, recordId, stepId: step.id };
}

/** Registers a record of the class, with its grants, and submits it. */
async function submit(recordClass: RecordClass, recordId: string, templateKey: string) {
  harness.module.register(recordId, {
    recordClass,
    contractId: recordClass === 'con' ? IDS.contract : null,
  });
  if (recordClass === 'grt') {
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
  }
  return inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: recordId },
      templateKey,
      factsPublic: {},
    }),
  );
}

const asApp = (statement: SQL, who: keyof typeof actor = 'author') =>
  harness.database.withScope(scopeFor(actor[who]), (tx) => tx.execute(statement));

const refusedBy = (constraint: string) => ({ cause: { code: '23503', constraint } });

/** The columns a child row repeats, taken from `other`, with the step of `step`. */
const classColumns = (other: Instance) =>
  other.recordClass === 'grt'
    ? { names: sql.raw(', record_type, record_id'), values: sql`, 'submittal', ${other.recordId}` }
    : other.recordClass === 'con'
      ? { names: sql.raw(', contract_id'), values: sql`, ${IDS.contract}` }
      : { names: sql.raw(''), values: sql.raw('') };

describe.each(CLASSES)('a %s row that names a step', (recordClass) => {
  const table = (name: string) => sql.identifier(`${PREFIX[recordClass]}workflow_${name}`);

  it('is a decision of the instance of that step', async () => {
    const [one, other] = [await instance(recordClass), await instance(recordClass)];
    const { names, values } = classColumns(other);
    const decide = (stepId: string, instanceId: string) =>
      asApp(sql`
        insert into ${table('decision')}
          (tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id,
           actor_organisation_id, outcome, decided_at ${names})
        values (${IDS.tenantA}, ${IDS.projectA1}, ${instanceId}, ${stepId}, 'review', 1,
           ${IDS.userReviewer}, ${IDS.orgConsultant}, 'approved', now() ${values})`);

    await expect(decide(one.stepId, other.instanceId)).rejects.toMatchObject(
      refusedBy(`${PREFIX[recordClass]}workflow_decision_step_fk`),
    );
  });

  it('is a timer of the instance of that step', async () => {
    const [one, other] = [await instance(recordClass), await instance(recordClass)];
    const { names, values } = classColumns(other);
    const scope = scopeFor(actor.author);

    await expect(
      asApp(sql`
        insert into ${table('timer')}
          (tenant_id, project_id, instance_id, step_id, kind, level, fire_at, party_org_id,
           participant_id ${names})
        values (${IDS.tenantA}, ${IDS.projectA1}, ${other.instanceId}, ${one.stepId}, 'reminder', 0,
           now(), ${scope.partyOrgId}, ${scope.participantId} ${values})`),
    ).rejects.toMatchObject(refusedBy(`${PREFIX[recordClass]}workflow_timer_step_fk`));
  });
});

describe('a contract work item', () => {
  // The application cannot write the table, so the owner does: only the key can refuse.
  it('is of the instance of the step it names', async () => {
    const [one, other] = [await instance('con'), await instance('con')];
    await expect(
      postgres.adminPool.query(
        `insert into con_work_item (tenant_id, project_id, owner_org_id, owner_user_id,
           instance_class, instance_id, step_id, step_key, record_type, record_id, contract_id)
         values ($1, $2, $3, $4, 'con', $5, $6, 'review', 'submittal', $7, $8)`,
        [
          IDS.tenantA,
          IDS.projectA1,
          IDS.orgConsultant,
          IDS.userReviewer2,
          other.instanceId,
          one.stepId,
          other.recordId,
          IDS.contract,
        ],
      ),
    ).rejects.toMatchObject({ code: '23503', constraint: 'con_work_item_step_fk' });
  });
});

const openItem = (
  at: Instance,
  over: { stepId?: string; instanceId?: string; owner?: string; org?: string } = {},
) => sql`
  select workflow_work_item_open(
    ${at.recordClass}, ${over.instanceId ?? at.instanceId}::uuid, ${over.stepId ?? at.stepId}::uuid,
    'review', 'submittal', ${at.recordId}::uuid,
    ${at.recordClass === 'con' ? IDS.contract : null}::uuid,
    ${over.org ?? IDS.orgConsultant}::uuid, ${over.owner ?? IDS.userReviewer2}::uuid, null)`;

const openItems = async (stepId: string): Promise<number> =>
  only(
    (
      await postgres.adminPool.query<{ n: number }>(
        `select count(*)::int as n from (select 1 from work_item where step_id = $1 and status = 'open'
           union all select 1 from con_work_item where step_id = $1 and status = 'open') i`,
        [stepId],
      )
    ).rows,
  ).n;

const close = (stepId: string) => sql`select workflow_work_item_close(${stepId}::uuid, 'closed')`;

describe.each(CLASSES)('the work-item functions for a %s step', (recordClass) => {
  it('open an item for the step, instance and class named together, and nothing else', async () => {
    const [at, other] = [await instance(recordClass), await instance(recordClass)];
    const refused = { cause: { code: '42501' } };

    await expect(asApp(openItem(at, { stepId: randomUUID() }))).rejects.toMatchObject(refused);
    await expect(asApp(openItem(at, { instanceId: other.instanceId }))).rejects.toMatchObject(
      refused,
    );
    const elsewhere = recordClass === 'wsh' ? 'grt' : 'wsh';
    await expect(asApp(openItem({ ...at, recordClass: elsewhere }))).rejects.toMatchObject(refused);
    await expect(asApp(openItem(at))).resolves.toBeDefined();
  });

  it('open an item only for a user of an active participant of the project', async () => {
    const at = await instance(recordClass);
    const refused = { cause: { code: '42501' } };

    await expect(asApp(openItem(at, { owner: randomUUID() }))).rejects.toMatchObject(refused);
    // A real person, named for a company they are not seated with.
    await expect(asApp(openItem(at, { org: IDS.orgClient }))).rejects.toMatchObject(refused);
  });

  it('closes the items of a company that was removed, and closes nothing by a random id', async () => {
    const at = await instance(recordClass);
    expect(await openItems(at.stepId)).toBeGreaterThan(0);
    const status = (value: string) =>
      postgres.adminPool.query(`update participants set status = $1 where id = $2`, [
        value,
        IDS.participantConsultant,
      ]);
    await asApp(openItem(at));
    await status('removed');
    try {
      await asApp(close(randomUUID()));
      await asApp(close(at.stepId));
      expect(await openItems(at.stepId)).toBe(0);
    } finally {
      await status('active');
    }
  });
});

describe('a company that cannot read the step', () => {
  it.each(['grt', 'con'] as const)('closes nothing on a %s step', async (recordClass) => {
    const at = await instance(recordClass);
    const before = await openItems(at.stepId);

    await asApp(close(at.stepId), 'client');

    expect(before).toBeGreaterThan(0);
    expect(await openItems(at.stepId)).toBe(before);
  });
});

/** The error of the database, as the application's role meets it. */
const refusal = async (statement: SQL, who: keyof typeof actor) => {
  const error: unknown = await asApp(statement, who).then(
    () => null,
    (reason: unknown) => reason,
  );
  const { code, message } = (error as { cause?: { code?: string; message?: string } } | null)
    ?.cause ?? { code: 'none', message: 'not refused' };
  return { code, message };
};

describe('a company that holds no grant on the record', () => {
  it('opens nothing on its grt step, and is told what a random step id is told', async () => {
    const at = await instance('grt');

    const named = await refusal(openItem(at), 'client');
    const random = await refusal(openItem(at, { stepId: randomUUID() }), 'client');

    expect(named.code).toBe('42501');
    expect(named).toEqual(random);
  });
});

describe.each(CLASSES)('opening an item on a %s step', (recordClass) => {
  it('names the record of the instance', async () => {
    const at = await instance(recordClass);

    await expect(asApp(openItem({ ...at, recordId: randomUUID() }))).rejects.toMatchObject({
      cause: { code: '42501' },
    });
  });

  it('is refused while the step is not open', async () => {
    const templateKey = `wf.integrity.serial.${recordClass}`;
    await publishTemplate(harness, templateKey, definition(serial(step('one'), step('two'))));
    const recordId = randomUUID();
    const snapshot = await submit(recordClass, recordId, templateKey);
    const at = { recordClass, recordId, instanceId: snapshot.state.id };

    await expect(
      asApp(openItem({ ...at, stepId: stepByKey(snapshot.state, 'two').id })),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(
      asApp(openItem({ ...at, stepId: stepByKey(snapshot.state, 'one').id })),
    ).resolves.toBeDefined();
  });
});

describe('a decision in a group of different people', () => {
  it('cancels the decider’s item on the other step and no one else’s', async () => {
    const templateKey = 'wf.integrity.group';
    await publishTemplate(
      harness,
      templateKey,
      definition([group('all', step('left'), step('right'))]),
    );
    harness.candidates.set('left', [actor.reviewer, actor.reviewer2]);
    harness.candidates.set('right', [actor.reviewer, actor.reviewer2]);
    const submitted = await submit('wsh', randomUUID(), templateKey);

    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: submitted.state.id,
        stepId: stepByKey(submitted.state, 'left').id,
        outcome: 'approved',
      }),
    );

    const items = await postgres.adminPool.query<{ user: string; status: string }>(
      `select owner_user_id as "user", status from work_item where step_id = $1 order by owner_user_id`,
      [stepByKey(submitted.state, 'right').id],
    );
    expect(items.rows).toEqual([
      { user: IDS.userReviewer, status: 'cancelled' },
      { user: IDS.userReviewer2, status: 'open' },
    ]);
  });
});

describe('what the definer may read of the grants', () => {
  it('is the grants of the bound tenant and project', async () => {
    const policy = await postgres.adminPool.query<{ using: string }>(
      `select pg_get_expr(polqual, polrelid) as using from pg_policy
        where polrelid = 'public.record_party_grant'::regclass and polname = 'workflow_definer_select'`,
    );

    expect(only(policy.rows).using).toBe(
      "((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid) AND (project_id = (NULLIF(current_setting('app.project_id'::text, true), ''::text))::uuid))",
    );
  });
});

describe('closing one person’s item', () => {
  it('leaves the others open', async () => {
    const at = await instance('wsh');
    await asApp(openItem(at));
    const before = await openItems(at.stepId);

    await asApp(
      sql`select workflow_work_item_close(${at.stepId}::uuid, 'cancelled', ${IDS.userReviewer2}::uuid)`,
    );

    expect(await openItems(at.stepId)).toBe(before - 1);
  });
});
