import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  recordTimerFailure,
  retryParkedTimer,
} from '../src/modules/platform/workflow/persistence/timer-attempts.js';
import { DueTimerFinder, TimerSweeper } from '../src/modules/platform/workflow/index.js';
import {
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  joinContract,
  only,
  scopeFor,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';
import { instanceWithTimer, publishSlaTemplate, TIMER_TABLES } from './support/workflow-timers.js';

/** What the security review of the timer tables asked to close and to pin down. */
let postgres: WorkflowPostgres;
let harness: Harness;
const DAY = 86_400_000;
const TABLES = [...Object.values(TIMER_TABLES), 'workflow_timer_attempt'];
/** Records whose lock raises this SQLSTATE. */
const failing = new Map<string, string>();

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  await publishSlaTemplate(harness);
  await joinContract(postgres, IDS.participantContractor);
  const lock = harness.module.lockRecord.bind(harness.module);
  vi.spyOn(harness.module, 'lockRecord').mockImplementation(async (tx, record) => {
    const code = failing.get(record.id);
    if (code !== undefined) {
      throw Object.assign(new Error('the database refused'), { code });
    }
    await lock(tx, record);
  });
});

afterAll(async () => {
  await postgres.stop();
});

afterEach(async () => {
  failing.clear();
  await postgres.adminPool.query('delete from workflow_timer_attempt');
  for (const table of Object.values(TIMER_TABLES)) {
    await postgres.adminPool.query(`delete from ${table}`);
  }
});

type RecordClass = keyof typeof TIMER_TABLES;
type Scope = Parameters<Harness['database']['withScope']>[0];

async function timerOf(recordClass: RecordClass, recordId: string = randomUUID()) {
  harness.module.register(recordId, {
    recordClass,
    contractId: recordClass === 'con' ? IDS.contract : null,
  });
  if (recordClass === 'grt') {
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
  }
  return instanceWithTimer(postgres, harness, recordClass, recordId);
}

const run = (scope: Scope, statement: SQL) =>
  harness.database.withScope(scope, async (tx) => (await tx.execute(statement)).rowCount);

const attemptOf = async (timerId: string) =>
  only(
    (
      await postgres.adminPool.query<{ attempts: number; parked: boolean; code: string | null }>(
        `select attempts, parked_at is not null as parked, last_error_code as code
           from workflow_timer_attempt where timer_id = $1 and participant_id = $2`,
        [timerId, IDS.participantContractor],
      )
    ).rows,
  );

const outsider = () => scopeFor(actor.client);

describe('a hidden timer id gives an outsider no answer a random one would not', () => {
  const bookkeeping = (timerId: string) => {
    const scope = outsider();
    return run(
      scope,
      sql`insert into workflow_timer_attempt (timer_id, tenant_id, project_id, party_org_id, participant_id)
          values (${timerId}, ${IDS.tenantA}, ${IDS.projectA1}, ${scope.partyOrgId}, ${scope.participantId})`,
    );
  };

  it('takes a bookkeeping row in the outsider’s own name for either, and ignores it', async () => {
    const { timerId } = await timerOf('con');

    expect(await bookkeeping(timerId)).toBe(1);
    expect(await bookkeeping(randomUUID())).toBe(1);

    const due = await new DueTimerFinder(postgres.timerPool).findDue(10);
    expect(due.map((timer) => [timer.timerId, timer.scope.participantId])).toEqual([
      [timerId, IDS.participantContractor],
    ]);
  });

  it.each(['wsh', 'grt', 'con'] as const)(
    'refuses a %s timer from another project the same way for a real and a random instance',
    async (recordClass) => {
      const { snapshot, recordId } = await timerOf(recordClass);
      const scope = { ...scopeFor(actor.author), projectId: IDS.projectA2 };
      const extra = {
        wsh: { columns: sql``, values: sql`` },
        grt: { columns: sql`, record_type, record_id`, values: sql`, 'submittal', ${recordId}` },
        con: { columns: sql`, contract_id`, values: sql`, ${IDS.contract}` },
      }[recordClass];
      const refusal = (instanceId: string) =>
        run(
          scope,
          sql`insert into ${sql.identifier(TIMER_TABLES[recordClass])}
                (tenant_id, project_id, instance_id, step_id, kind, fire_at, party_org_id, participant_id${extra.columns})
              values (${IDS.tenantA}, ${IDS.projectA2}, ${instanceId}, ${randomUUID()}, 'reminder', now(),
                      ${scope.partyOrgId}, ${scope.participantId}${extra.values})`,
        ).then(
          () => 'accepted',
          (error: unknown) => (error as { cause: { code: string } }).cause.code,
        );

      const real = await refusal(snapshot.state.id);
      expect(real).not.toBe('accepted');
      expect(real).toBe(await refusal(randomUUID()));
    },
  );
});

describe('a hidden step id gives an outsider no answer a random one would not', () => {
  it('refuses a grt timer under a step id of another record exactly as under a random one', async () => {
    const hidden = await timerOf('grt');
    const own = await timerOf('grt');
    const step = only(
      (
        await postgres.adminPool.query<{ step_id: string; kind: string; level: number }>(
          'select step_id, kind, level from grt_workflow_timer where id = $1',
          [hidden.timerId],
        )
      ).rows,
    );
    const scope = scopeFor(actor.author);

    const refusal = (stepId: string) =>
      run(
        scope,
        sql`insert into grt_workflow_timer
              (tenant_id, project_id, instance_id, record_type, record_id, step_id, kind, level,
               fire_at, party_org_id, participant_id)
            values (${IDS.tenantA}, ${IDS.projectA1}, ${own.snapshot.state.id}, 'submittal',
                    ${own.recordId}, ${stepId}, ${step.kind}, ${step.level}, now(),
                    ${scope.partyOrgId}, ${scope.participantId})`,
      ).then(
        () => 'accepted',
        (error: unknown) => (error as { cause: { constraint: string } }).cause.constraint,
      );

    expect(await refusal(step.step_id)).toBe('grt_workflow_timer_step_fk');
    expect(await refusal(randomUUID())).toBe('grt_workflow_timer_step_fk');
  });

  it.each([
    ['workflow_timer', 'tenant_id,project_id,step_id,kind,level'],
    ['grt_workflow_timer', 'tenant_id,project_id,record_type,record_id,step_id,kind,level'],
    ['con_workflow_timer', 'tenant_id,project_id,contract_id,step_id,kind,level'],
  ])('keys the one-timer rule of %s by what the writer must be able to see', async (table, key) => {
    // A partial unique index, not a constraint: cancelled timers stay beside their replacements.
    const { rows } = await postgres.adminPool.query<{ columns: string; live: string }>(
      `select string_agg(a.attname, ',' order by k.position) as columns,
              pg_get_expr(i.indpred, i.indrelid) as live
         from pg_index i
         cross join lateral unnest(i.indkey::int2[]) with ordinality as k(attnum, position)
         join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
        where i.indexrelid = to_regclass($1) and i.indisunique
        group by i.indexrelid, i.indpred, i.indrelid`,
      [`${table}_step_kind_level_uq`],
    );

    expect(rows).toEqual([{ columns: key, live: "(status <> 'cancelled'::text)" }]);
  });
});

describe('a con timer names the contract of its instance', () => {
  it('is refused under another contract', async () => {
    const { snapshot } = await timerOf('con');
    const other = randomUUID();
    const scope = scopeFor(actor.author);

    // As the owner, so that only the foreign key can refuse.
    await expect(
      postgres.adminPool.query(
        `insert into con_workflow_timer
           (tenant_id, project_id, instance_id, contract_id, step_id, kind, fire_at,
            party_org_id, participant_id)
         values ($1, $2, $3, $4, $5, 'reminder', now(), $6, $7)`,
        [
          IDS.tenantA,
          IDS.projectA1,
          snapshot.state.id,
          other,
          randomUUID(),
          scope.partyOrgId,
          scope.participantId,
        ],
      ),
    ).rejects.toMatchObject({ code: '23503', constraint: 'con_workflow_timer_instance_fk' });
  });
});

describe('the scope that scheduled a timer', () => {
  it.each(['attempts', 'next_attempt_at', 'parked_at', 'last_error_code', 'access_lost_at'])(
    'cannot read %s, which would tell it when a timer it lost sight of fell due',
    async (column) => {
      const { timerId } = await timerOf('grt');

      await expect(
        run(
          scopeFor(actor.author),
          sql`select ${sql.identifier(column)} from workflow_timer_attempt where timer_id = ${timerId}`,
        ),
      ).rejects.toHaveProperty('cause.code', '42501');
    },
  );
});

describe('the grants on the timer tables', () => {
  const columnsOf = async (grantee: string, privilege: string) => {
    const { rows } = await postgres.adminPool.query<{ name: string }>(
      `select table_name || '.' || column_name as name from information_schema.column_privileges
        where grantee = $1 and privilege_type = $2 and table_name = any($3) order by 1`,
      [grantee, privilege, TABLES],
    );
    return rows.map((row) => row.name);
  };

  it('lets the application move a timer on and report a failure, and nothing more', async () => {
    expect(await columnsOf('pm_app', 'UPDATE')).toEqual(
      [
        ...Object.values(TIMER_TABLES).flatMap((table) =>
          ['fired_at', 'row_version', 'status'].map((column) => `${table}.${column}`),
        ),
        'workflow_timer_attempt.last_error_code',
      ].sort(),
    );
    expect(
      (await columnsOf('pm_app', 'SELECT')).filter((name) =>
        name.startsWith('workflow_timer_attempt.'),
      ),
    ).toEqual(
      ['participant_id', 'party_org_id', 'project_id', 'tenant_id', 'timer_id'].map(
        (column) => `workflow_timer_attempt.${column}`,
      ),
    );
  });

  it('lets the tick read the four tables and change none', async () => {
    const { rows } = await postgres.adminPool.query<{ grant: string }>(
      `select table_name || ':' || privilege_type as grant from information_schema.table_privileges
        where grantee = 'pm_timer' order by 1`,
    );
    expect(rows.map((row) => row.grant)).toEqual(TABLES.map((table) => `${table}:SELECT`).sort());
    expect(await columnsOf('pm_timer', 'UPDATE')).toEqual([]);
    expect(await columnsOf('pm_timer', 'INSERT')).toEqual([]);
  });

  it.each(['wsh', 'grt', 'con'] as const)(
    'shows the tick only the %s timers that are pending and due',
    async (recordClass) => {
      const due = await timerOf(recordClass);
      const later = await timerOf(recordClass);
      const done = await timerOf(recordClass);
      const table = TIMER_TABLES[recordClass];
      await postgres.adminPool.query(
        `update ${table} set fire_at = now() + interval '1 day' where id = $1`,
        [later.timerId],
      );
      await postgres.adminPool.query(`update ${table} set status = 'cancelled' where id = $1`, [
        done.timerId,
      ]);

      const { rows } = await postgres.timerPool.query<{ id: string }>(`select id from ${table}`);

      expect(rows).toEqual([{ id: due.timerId }]);
    },
  );
});

describe('counting a failure', () => {
  const count = (timerId: string) =>
    harness.database.withScope(scopeFor(actor.author), (tx) =>
      recordTimerFailure(tx, timerId, 'UNEXPECTED'),
    );

  it('leaves a timer that is not parked alone when a retry is asked for', async () => {
    const { timerId } = await timerOf('wsh');
    await count(timerId);

    const retried = await harness.database.withScope(scopeFor(actor.author), (tx) =>
      retryParkedTimer(tx, timerId),
    );

    expect(retried).toBe(false);
    expect(await attemptOf(timerId)).toMatchObject({ attempts: 1, code: 'UNEXPECTED' });
  });

  it.each(['fired', 'cancelled'])('counts nothing on a %s timer', async (status) => {
    const { timerId } = await timerOf('wsh');
    await postgres.adminPool.query(`update workflow_timer set status = $2 where id = $1`, [
      timerId,
      status,
    ]);

    expect(await count(timerId)).toBeFalsy();
    expect(await attemptOf(timerId)).toMatchObject({ attempts: 0, code: null });
  });

  it.each(['P0001', 'XX000'])('stores SQLSTATE %s as a database error', async (code) => {
    const recordId = randomUUID();
    const { timerId } = await timerOf('wsh', recordId);
    failing.set(recordId, code);
    // The engine's own clock has to be past the timer too, or the tick finds nothing to do.
    harness.clock.at = new Date(Date.now() - 1000);
    const sweeper = new TimerSweeper(
      new DueTimerFinder(postgres.timerPool),
      harness.database,
      harness.engine,
      {
        failed: () => undefined,
        parked: () => undefined,
        blocked: () => undefined,
        deemedWithheld: () => undefined,
      },
    );

    await sweeper.sweep(10);

    expect(await attemptOf(timerId)).toMatchObject({ attempts: 1, code: 'DATABASE_ERROR' });
    harness.clock.at = new Date(Date.now() - 30 * DAY);
  });
});
