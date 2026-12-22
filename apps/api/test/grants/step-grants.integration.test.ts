import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { markSystemWriter } from '../../src/platform/grants/system-writer.js';
import { findTableClassViolations } from '../support/table-class-fitness.js';
import { type GrantsFixture, IDS, newId, startGrantsFixture } from './grants-fixture.js';
import { sampleReviewSql, SHEET, SHEET_REVISION } from './sample-review.js';
import { stepChains } from './step-chain.js';

// pm_grants.grant_step_reviewer_access (P-GRT2): the chain contractor -> consultant -> client, on
// a record with a revision. One test per refusal, then the mutations that show each one is real.

const FUNCTION = 'pm_grants.grant_step_reviewer_access(uuid, text, uuid)';
const state = (code: string) => ({ cause: { code } });

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  await fixture.postgres.adminPool.query(await sampleReviewSql());
  await fixture.postgres.adminPool.query(
    `insert into workflow_template_version (tenant_id, template_key, version, definition, definition_hash)
     values ($1, 'sample.review', 1, '{}'::jsonb, repeat('0', 64))`,
    [IDS.tenantA],
  );
});

afterAll(async () => {
  await fixture.stop();
});

const admin = () => fixture.postgres.adminPool;

const { newSheet, chain, decide, open, pass, give, grantsOn } = stepChains(() => fixture);
const refused = (reason: string) => ({ reason });

describe('grant_step_reviewer_access', () => {
  it('shows the record and its revision to the company of the open step, as reviewer', async () => {
    const { sheet, revision } = await newSheet();
    const [step] = await chain(sheet, {});

    await expect(pass(IDS.contractor, step, sheet)).resolves.toMatchObject({
      orgId: IDS.consultant,
      grantRole: 'reviewer',
      changed: true,
    });
    await pass(IDS.contractor, step, revision, SHEET_REVISION);

    const expected = [{ org_id: IDS.consultant, grant_role: 'reviewer', by: IDS.contractor }];
    expect(await grantsOn(sheet)).toEqual(expected);
    expect(await grantsOn(revision)).toEqual(expected);
    await expect(pass(IDS.contractor, step, sheet)).resolves.toMatchObject({ changed: false });
  });

  it('lets the company whose step is decided pass the record to the next one', async () => {
    const { sheet } = await newSheet();
    const [first, second] = await chain(sheet, {}, { org: IDS.client, status: 'pending' });
    await pass(IDS.contractor, first, sheet);
    await decide(first, IDS.consultant);
    await open(second);

    await pass(IDS.consultant, second, sheet);

    expect((await grantsOn(sheet)).map((row) => row.org_id)).toContain(IDS.client);
  });

  it('keeps the role a company already has', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, { org: IDS.contractor });

    await expect(pass(IDS.contractor, step, sheet)).resolves.toMatchObject({ changed: false });
    expect(await grantsOn(sheet)).toEqual([]);
  });

  it('works in the timer’s transaction, for a caller no longer active', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});
    await admin().query(
      `update participants set status = 'suspended' where organisation_id = $1 and project_id = $2`,
      [IDS.contractor, IDS.projectA1],
    );
    try {
      await expect(pass(IDS.contractor, step, sheet)).rejects.toMatchObject(
        refused('CALLER_NOT_LIVE'),
      );
      await fixture.asParty(IDS.contractor, async (tx) => {
        await markSystemWriter(tx, 'workflow_timer');
        await fixture.grants.grantToOpenStep(tx, 'workflow_timer', {
          stepId: step,
          recordType: SHEET,
          recordId: sheet,
        });
      });
      expect(await grantsOn(sheet)).toHaveLength(1);
    } finally {
      await admin().query(
        `update participants set status = 'active' where organisation_id = $1 and project_id = $2`,
        [IDS.contractor, IDS.projectA1],
      );
    }
  });

  it.each(['pending', 'decided'] as const)('refuses a %s step', async (status) => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, { status });

    await expect(pass(IDS.contractor, step, sheet)).rejects.toMatchObject(refused('STEP_NOT_OPEN'));
    expect(await grantsOn(sheet)).toEqual([]);
  });

  it('refuses another record, and the revision of another record', async () => {
    const mine = await newSheet();
    const other = await newSheet();
    const [step] = await chain(mine.sheet, {});

    await expect(pass(IDS.contractor, step, other.sheet)).rejects.toMatchObject(
      refused('STEP_NOT_OPEN'),
    );
    await expect(pass(IDS.contractor, step, other.revision, SHEET_REVISION)).rejects.toMatchObject(
      refused('STEP_NOT_OPEN'),
    );
    expect(await grantsOn(other.sheet)).toEqual([]);
  });

  it('refuses a record and its parts when the approval is about another type with that id', async () => {
    const { sheet, revision } = await newSheet();
    const [step] = await chain(sheet, { recordType: 'sample_other' });

    await expect(pass(IDS.contractor, step, sheet)).rejects.toMatchObject(refused('STEP_NOT_OPEN'));
    await expect(pass(IDS.contractor, step, revision, SHEET_REVISION)).rejects.toMatchObject(
      refused('STEP_NOT_OPEN'),
    );
  });

  it('refuses a missing argument, an unknown record type and a transaction with no company', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});

    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(
          sql`select * from pm_grants.grant_step_reviewer_access(null, ${SHEET}::text, ${sheet}::uuid)`,
        ),
      ),
    ).rejects.toMatchObject(state('GR002'));
    await expect(pass(IDS.contractor, step, sheet, 'sample_unknown')).rejects.toMatchObject(
      refused('RECORD_TYPE_NOT_DECLARED'),
    );
    await expect(
      fixture.database.withScope({ tenantId: IDS.tenantA, projectId: IDS.projectA1 }, (tx) =>
        tx.execute(
          sql`select * from pm_grants.grant_step_reviewer_access(${step}::uuid, ${SHEET}::text, ${sheet}::uuid)`,
        ),
      ),
    ).rejects.toMatchObject(state('GR001'));
  });

  it('answers "not found" to a company that does not hold the record', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});

    await expect(pass(IDS.client, step, sheet)).rejects.toMatchObject(refused('RECORD_NOT_FOUND'));
  });

  it('refuses a company that files its own revision under a sheet it does not hold', async () => {
    const { sheet } = await newSheet();
    const [step, pending] = await chain(sheet, {}, { status: 'pending' });
    const revision = newId();
    await fixture.asParty(IDS.client, async (tx) => {
      await tx.execute(sql`insert into grt_sample_sheet_revision (id, tenant_id, project_id, sheet_id)
        values (${revision}, ${IDS.tenantA}, ${IDS.projectA1}, ${sheet})`);
      await tx.execute(
        sql`select pm_grants.grant_record_access(${SHEET_REVISION}::text, ${revision}::uuid, ${IDS.client}::uuid, 'originator')`,
      );
    });

    // One answer for an open, a pending and an unknown step.
    for (const target of [step, pending, newId()]) {
      await expect(pass(IDS.client, target, revision, SHEET_REVISION)).rejects.toMatchObject(
        refused('STEP_NOT_OPEN'),
      );
    }
    expect(await grantsOn(revision)).toEqual([]);
  });

  it('refuses a holder that is one of the candidates of an earlier step but did not decide it', async () => {
    const { sheet } = await newSheet();
    const [first, second] = await chain(
      sheet,
      { org: [IDS.consultant, IDS.client] },
      { org: IDS.client, status: 'pending' },
    );
    await give(sheet, IDS.consultant, 'copy');
    await decide(first, IDS.client);
    await open(second);

    await expect(pass(IDS.consultant, second, sheet)).rejects.toMatchObject(
      refused('NOT_CONTROLLER'),
    );
  });

  it('refuses the company that decided a sibling step of the same stage', async () => {
    const { sheet } = await newSheet();
    const [first, sibling] = await chain(sheet, {}, { org: IDS.client, stage: 0 });
    await give(sheet, IDS.consultant, 'reviewer');
    await decide(first, IDS.consultant);

    await expect(pass(IDS.consultant, sibling, sheet)).rejects.toMatchObject(
      refused('NOT_CONTROLLER'),
    );
  });

  it('does not count a decision of an earlier cycle, so a returned record starts again', async () => {
    const { sheet } = await newSheet();
    const [first, second] = await chain(
      sheet,
      { status: 'decided' },
      { org: IDS.client, cycle: 2 },
    );
    await decide(first, IDS.consultant);
    await give(sheet, IDS.consultant, 'reviewer');

    await expect(pass(IDS.consultant, second, sheet)).rejects.toMatchObject(
      refused('NOT_CONTROLLER'),
    );
    await expect(pass(IDS.contractor, second, sheet)).resolves.toMatchObject({ changed: true });
  });

  it('lets the timer open two deemed steps in a row for whoever opened the first', async () => {
    const asTimer = (caller: string, step: string, sheet: string) =>
      fixture.asParty(caller, async (tx) => {
        await markSystemWriter(tx, 'workflow_timer');
        return fixture.grants.grantToOpenStep(tx, 'workflow_timer', {
          stepId: step,
          recordType: SHEET,
          recordId: sheet,
        });
      });
    const pending = { status: 'pending' as const };
    // The originator's timer, then the timer of the company that decided the first step.
    for (const [caller, firstDecider] of [
      [IDS.contractor, null],
      [IDS.consultant, IDS.consultant],
    ] as const) {
      const { sheet } = await newSheet();
      const [first, second, third] = await chain(
        sheet,
        {},
        { org: IDS.client, ...pending },
        { org: IDS.consultant, ...pending },
      );
      await pass(IDS.contractor, first, sheet);
      await decide(first, firstDecider);
      await open(second);
      await asTimer(caller, second, sheet);
      await decide(second, null);
      await open(third);

      await expect(asTimer(caller, third, sheet)).resolves.toMatchObject({ changed: false });
    }
  });

  it.each([
    ['closed', `update grt_workflow_instance set status = 'closed', close_outcome = 'approved'`],
    ['in a later cycle than the step', `update grt_workflow_instance set cycle = 2`],
  ])('refuses a step of an approval that is %s', async (_name, change) => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});
    await admin().query(`${change} where record_id = $1`, [sheet]);

    await expect(pass(IDS.contractor, step, sheet)).rejects.toMatchObject(refused('STEP_NOT_OPEN'));
    expect(await grantsOn(sheet)).toEqual([]);
  });

  it.each([
    ['no organisation', [], 'STEP_ORGANISATION_UNCLEAR'],
    ['two organisations', [IDS.consultant, IDS.client], 'STEP_ORGANISATION_UNCLEAR'],
    ['an organisation outside the project', [IDS.outsider], 'GRANTEE_NOT_PARTICIPANT'],
    ['a removed participant', [IDS.removed], 'GRANTEE_NOT_PARTICIPANT'],
    ['a company without a login', [IDS.subcontractor], 'GRANTEE_RECORD_ONLY'],
  ] as const)('refuses a step naming %s', async (_name, org, reason) => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, { org });

    await expect(pass(IDS.contractor, step, sheet)).rejects.toMatchObject(refused(reason));
    expect(await grantsOn(sheet)).toEqual([]);
  });

  it('refuses a stricter isolation level', async () => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, {});

    const client = await admin().connect();
    try {
      await client.query('begin isolation level repeatable read');
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
           set_config('app.party_org_id', $3, true)`,
        [IDS.tenantA, IDS.projectA1, IDS.contractor],
      );
      await expect(
        client.query(`select * from pm_grants.grant_step_reviewer_access($1, $2, $3)`, [
          step,
          SHEET,
          sheet,
        ]),
      ).rejects.toMatchObject({ code: 'GR013' });
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  // Each mutation removes one check from the live function and shows the refusal it gave is gone.
  it.each([
    ['open step', "AND s.status = 'open'", '', { status: 'pending' as const }],
    ['one organisation', '<> 1 OR', '< 1 OR', { org: [IDS.consultant, IDS.client] }],
  ])('mutation: without the %s check the refusal is gone', async (_name, from, to, shape) => {
    const { sheet } = await newSheet();
    const [step] = await chain(sheet, shape);
    await withMutation(from, to, async () => {
      await expect(pass(IDS.contractor, step, sheet)).resolves.toMatchObject({
        grantRole: 'reviewer',
      });
    });
    await expect(pass(IDS.contractor, step, sheet)).rejects.toHaveProperty('reason');
  });

  it.each([
    ['cycle', 'AND d.cycle = v_step.cycle', '', 2, 1],
    ['earlier stage', 'AND d.stage_index < v_step.stage_index', '', 1, 0],
  ])(
    'mutation: without the %s check a company that may not passes the record on',
    async (_name, from, to, cycle, stage) => {
      const { sheet } = await newSheet();
      const [first, second] = await chain(
        sheet,
        { status: 'decided' },
        { org: IDS.client, cycle, stage },
      );
      await decide(first, IDS.consultant);
      await give(sheet, IDS.consultant, 'reviewer');

      await withMutation(from, to, async () => {
        await expect(pass(IDS.consultant, second, sheet)).resolves.toMatchObject({
          grantRole: 'reviewer',
        });
      });
    },
  );

  it('mutation: without the parent proof another record’s revision is granted', async () => {
    const mine = await newSheet();
    const other = await newSheet();
    const [step] = await chain(mine.sheet, {});

    await withMutation('AND r.%I = $4', 'AND $4 IS NOT NULL AND r.%I IS NOT NULL', async () => {
      await pass(IDS.contractor, step, other.revision, SHEET_REVISION);
    });
    expect(await grantsOn(other.revision)).toHaveLength(1);
  });
});

async function withMutation(from: string, to: string, run: () => Promise<void>): Promise<void> {
  const { rows } = await admin().query<{ definition: string }>(
    `select pg_get_functiondef($1::regprocedure) as definition`,
    [FUNCTION],
  );
  const original = rows[0]?.definition ?? '';
  expect(original.includes(from), `"${from}" is no longer in the function`).toBe(true);
  await admin().query(original.replace(from, to));
  try {
    await run();
  } finally {
    await admin().query(original);
  }
}

describe('parts of a record', () => {
  const lines = (org: string) =>
    fixture.asParty(org, async (tx) => {
      const result = await tx.execute<{ body: string }>(
        sql`select body from grt_sample_sheet_line order by body`,
      );
      return result.rows.map((row) => row.body);
    });
  const addLine = (org: string, sheet: string, body: string) =>
    fixture.asParty(org, (tx) =>
      tx.execute(sql`insert into grt_sample_sheet_line (id, tenant_id, project_id, sheet_id, body)
        values (${newId()}, ${IDS.tenantA}, ${IDS.projectA1}, ${sheet}, ${body})`),
    );

  it('is seen and written by those who hold the record, and no one else', async () => {
    const { sheet } = await newSheet();
    await addLine(IDS.contractor, sheet, 'line-a');

    expect(await lines(IDS.contractor)).toContain('line-a');
    expect(await lines(IDS.consultant)).not.toContain('line-a');
    await expect(addLine(IDS.consultant, sheet, 'line-b')).rejects.toMatchObject(state('42501'));

    const [step] = await chain(sheet, {});
    await pass(IDS.contractor, step, sheet);
    expect(await lines(IDS.consultant)).toContain('line-a');
  });

  it('cannot move to another record, and a revision cannot move to another sheet', async () => {
    const mine = await newSheet();
    const other = await newSheet();
    await addLine(IDS.contractor, mine.sheet, 'line-move');

    for (const statement of [
      sql`update grt_sample_sheet_line set sheet_id = ${other.sheet} where body = 'line-move'`,
      sql`update grt_sample_sheet_revision set sheet_id = ${other.sheet} where id = ${mine.revision}`,
    ]) {
      await expect(
        fixture.asParty(IDS.contractor, (tx) => tx.execute(statement)),
      ).rejects.toMatchObject(state('GR010'));
    }
  });

  it('cannot be declared when its read rule does not ask for a grant on the parent', async () => {
    await admin().query(`create table grt_sample_open (
      id uuid primary key, tenant_id uuid not null, project_id uuid not null, sheet_id uuid not null,
      foreign key (tenant_id, project_id, sheet_id) references grt_sample_sheet (tenant_id, project_id, id))`);
    await admin().query(`alter table grt_sample_open enable row level security`);
    await admin().query(`alter table grt_sample_open force row level security`);
    await admin().query(`create policy tenant_project_scope on grt_sample_open using (true)`);
    await admin().query(
      `create policy grt_record_grant on grt_sample_open as restrictive using (true) with check (true)`,
    );

    await expect(
      admin().query(`select public.grt_declare_child_table('grt_sample_open', $1, 'sheet_id')`, [
        SHEET,
      ]),
    ).rejects.toThrow(/lacks the RESTRICTIVE grt_record_grant policy/);
  });

  it('cannot be declared without the foreign key that ties it to its parent', async () => {
    await admin().query(`create table grt_sample_loose (
      id uuid primary key, tenant_id uuid not null, project_id uuid not null, sheet_id uuid not null)`);
    await admin().query(`alter table grt_sample_loose enable row level security`);
    await admin().query(`alter table grt_sample_loose force row level security`);

    await expect(
      admin().query(`select public.grt_declare_child_table('grt_sample_loose', $1, 'sheet_id')`, [
        SHEET,
      ]),
    ).rejects.toThrow(/foreign key/);
  });
});

describe('the declarations under the fitness rules', () => {
  const classes = {
    'public.grt_sample_sheet': 'GRT',
    'public.grt_sample_sheet_revision': 'GRT',
    'public.grt_sample_sheet_line': 'GRT',
  } as const;
  const violations = async () =>
    (
      await findTableClassViolations(admin(), { tableClasses: classes, checkUnclassified: false })
    ).filter((violation) => violation.table in classes);

  it('accepts a record, a record that is part of it, and a part without a grant', async () => {
    expect(await violations()).toEqual([]);
  });

  it('refuses a part whose read rule no longer ties the grant to its parent', async () => {
    const { rows } = await admin().query<{ qual: string }>(
      `select qual from pg_policies
        where tablename = 'grt_sample_sheet_line' and policyname = 'grt_record_grant'`,
    );
    await admin().query(`alter policy grt_record_grant on grt_sample_sheet_line using (true)`);
    try {
      expect((await violations()).map((violation) => violation.rule)).toContain(
        'class-restrictive-policy-trivial',
      );
    } finally {
      await admin().query(
        `alter policy grt_record_grant on grt_sample_sheet_line using (${rows[0]?.qual ?? 'false'})`,
      );
    }
  });

  it.each([
    ['grt_child_of', 'grt_sample_sheet_line'],
    ['grt_record_parent', 'grt_sample_sheet_revision'],
    ['grt_identity_immutable', 'grt_sample_sheet'],
  ])('refuses a disabled %s trigger', async (trigger, table) => {
    await admin().query(`alter table ${table} disable trigger ${trigger}`);
    try {
      expect(await violations()).toContainEqual(
        expect.objectContaining({ rule: 'grt-guard-trigger-invalid', table: `public.${table}` }),
      );
    } finally {
      await admin().query(`alter table ${table} enable trigger ${trigger}`);
    }
  });

  // Each variant keeps the trigger's name and leaves some update unguarded.
  const BEFORE_UPDATE = 'BEFORE UPDATE ON public.';
  it.each<[string, string, string, (definition: string) => string]>([
    [
      'fires on insert only',
      'grt_child_of',
      'grt_sample_sheet_line',
      (sql_) => sql_.replace(BEFORE_UPDATE, 'BEFORE INSERT ON public.'),
    ],
    [
      'fires for named columns only',
      'grt_child_of',
      'grt_sample_sheet_line',
      (sql_) => sql_.replace(BEFORE_UPDATE, 'BEFORE UPDATE OF id ON public.'),
    ],
    [
      'never passes its WHEN condition',
      'grt_child_of',
      'grt_sample_sheet_line',
      (sql_) => sql_.replace('FOR EACH ROW', 'FOR EACH ROW WHEN (false)'),
    ],
    [
      'guards deletes instead of updates',
      'grt_identity_immutable',
      'grt_sample_sheet',
      (sql_) => sql_.replace(BEFORE_UPDATE, 'BEFORE DELETE ON public.'),
    ],
    [
      'fires on insert instead of update',
      'grt_record_parent',
      'grt_sample_sheet_revision',
      (sql_) => sql_.replace(BEFORE_UPDATE, 'BEFORE INSERT ON public.'),
    ],
    [
      'calls another function',
      'grt_child_of',
      'grt_sample_sheet_line',
      (sql_) =>
        sql_.replace(
          /EXECUTE FUNCTION .*$/,
          'EXECUTE FUNCTION suppress_redundant_updates_trigger()',
        ),
    ],
  ])('refuses a guard trigger that %s', async (_name, trigger, table, bend) => {
    await withTrigger(trigger, table, bend, async () => {
      expect(await violations()).toContainEqual(
        expect.objectContaining({ rule: 'grt-guard-trigger-invalid', table: `public.${table}` }),
      );
    });
    expect(await violations()).toEqual([]);
  });

  it('refuses a declared record that lost its identity trigger', async () => {
    await withTrigger('grt_identity_immutable', 'grt_sample_sheet', null, async () => {
      expect(await violations()).toContainEqual(
        expect.objectContaining({
          rule: 'grt-guard-trigger-invalid',
          detail: 'has no grt_identity_immutable trigger',
        }),
      );
    });
  });
});

/** Runs `run` with the trigger dropped, or recreated as `bend` rewrites it, then puts it back. */
async function withTrigger(
  trigger: string,
  table: string,
  bend: ((definition: string) => string) | null,
  run: () => Promise<void>,
): Promise<void> {
  const { rows } = await admin().query<{ definition: string }>(
    `select pg_get_triggerdef(oid) as definition from pg_trigger
      where tgname = $1 and tgrelid = $2::regclass`,
    [trigger, table],
  );
  const original = rows[0]?.definition ?? '';
  const bent = bend?.(original);
  expect(bent, 'the variant must differ from the trigger').not.toBe(original);
  await admin().query(`drop trigger ${trigger} on ${table}`);
  try {
    if (bent !== undefined) {
      await admin().query(bent);
    }
    await run();
  } finally {
    await admin().query(`drop trigger if exists ${trigger} on ${table}`);
    await admin().query(original);
  }
}
