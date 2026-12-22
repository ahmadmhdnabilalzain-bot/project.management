import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { markSystemWriter } from '../../src/platform/grants/system-writer.js';
import { findTableClassViolations } from '../support/table-class-fitness.js';
import { type GrantsFixture, IDS, newId, startGrantsFixture } from './grants-fixture.js';
import { sampleReviewSql, SHEET, SHEET_REVISION } from './sample-review.js';

// pm_grants.grant_step_reviewer_access (P-GRT2): the chain contractor -> consultant -> client, on
// a record with a revision. One test per refusal, then the mutations that show each one is real.

const FUNCTION = 'pm_grants.grant_step_reviewer_access(uuid, text, uuid)';
const USER = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1';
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

/** A sheet and its first revision, both held by the contractor alone. */
async function newSheet(): Promise<{ sheet: string; revision: string }> {
  const sheet = newId();
  const revision = newId();
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`insert into grt_sample_sheet (id, tenant_id, project_id)
      values (${sheet}, ${IDS.tenantA}, ${IDS.projectA1})`);
    await tx.execute(sql`insert into grt_sample_sheet_revision (id, tenant_id, project_id, sheet_id)
      values (${revision}, ${IDS.tenantA}, ${IDS.projectA1}, ${sheet})`);
    for (const [type, id] of [
      [SHEET, sheet],
      [SHEET_REVISION, revision],
    ]) {
      await tx.execute(
        sql`select pm_grants.grant_record_access(${type}::text, ${id}::uuid, ${IDS.contractor}::uuid, 'originator')`,
      );
    }
  });
  return { sheet, revision };
}

interface Step {
  readonly org?: string | readonly string[];
  readonly status?: 'pending' | 'open' | 'decided';
  readonly cycle?: number;
  /** The record type of the instance, to put it on something that is not a sheet. */
  readonly recordType?: string;
}

/** An instance on the sheet with these steps, written by the superuser. Returns the step ids. */
async function chain(sheet: string, ...steps: Step[]): Promise<[string, string]> {
  const instance = newId();
  const recordType = steps[0]?.recordType ?? SHEET;
  await admin().query(
    `insert into grt_workflow_instance (id, tenant_id, project_id, record_type, record_id,
       template_key, template_version, submitter_id, submitter_organisation_id, submitter_ids)
     values ($1, $2, $3, $4, $5, 'sample.review', 1, $6, $7, jsonb_build_array($8::text))`,
    [instance, IDS.tenantA, IDS.projectA1, recordType, sheet, USER, IDS.contractor, USER],
  );
  const ids: string[] = [];
  for (const [index, step] of steps.entries()) {
    const id = newId();
    const status = step.status ?? 'open';
    const orgs = typeof step.org === 'string' ? [step.org] : (step.org ?? [IDS.consultant]);
    await admin().query(
      `insert into grt_workflow_step (id, tenant_id, project_id, instance_id, record_type, record_id,
         step_key, stage_index, cycle, status, outcome, candidates)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
      [
        id,
        IDS.tenantA,
        IDS.projectA1,
        instance,
        recordType,
        sheet,
        `step${String(index)}`,
        index,
        step.cycle ?? 1,
        status,
        status === 'decided' ? 'approved' : null,
        JSON.stringify(orgs.map((organisationId) => ({ userId: USER, organisationId }))),
      ],
    );
    ids.push(id);
  }
  return ids as [string, string];
}

const pass = (caller: string, step: string, record: string, type = SHEET) =>
  fixture.asParty(caller, (tx) =>
    fixture.grants.grantToOpenStep(
      tx,
      { userId: IDS.user },
      {
        stepId: step,
        recordType: type,
        recordId: record,
      },
    ),
  );
const refused = (reason: string) => ({ reason });

const grantsOn = async (record: string) => {
  const { rows } = await admin().query<{ org_id: string; grant_role: string; by: string }>(
    `select org_id, grant_role, granted_by_org_id as by from record_party_grant
      where record_id = $1 and grant_role <> 'originator' order by org_id`,
    [record],
  );
  return rows;
};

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
    await admin().query(
      `update grt_workflow_step set status = 'decided', outcome = 'approved' where id = $1`,
      [first],
    );
    await admin().query(`update grt_workflow_step set status = 'open' where id = $1`, [second]);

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
      refused('RECORD_NOT_UNDER_REVIEW'),
    );
    await expect(pass(IDS.contractor, step, other.revision, SHEET_REVISION)).rejects.toMatchObject(
      refused('RECORD_NOT_UNDER_REVIEW'),
    );
    expect(await grantsOn(other.sheet)).toEqual([]);
  });

  it('refuses a record and its parts when the approval is about another type with that id', async () => {
    const { sheet, revision } = await newSheet();
    const [step] = await chain(sheet, { recordType: 'sample_other' });

    await expect(pass(IDS.contractor, step, sheet)).rejects.toMatchObject(
      refused('RECORD_NOT_UNDER_REVIEW'),
    );
    await expect(pass(IDS.contractor, step, revision, SHEET_REVISION)).rejects.toMatchObject(
      refused('RECORD_NOT_UNDER_REVIEW'),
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

  it('refuses a holder that is neither originator nor the company of a decided step', async () => {
    const { sheet } = await newSheet();
    const [open] = await chain(sheet, { org: IDS.client }, { status: 'pending' });
    await fixture.asParty(IDS.contractor, async (tx) => {
      await fixture.grants.grant(
        tx,
        { userId: IDS.user },
        {
          recordType: SHEET,
          recordId: sheet,
          orgId: IDS.consultant,
          grantRole: 'copy',
        },
      );
    });

    await expect(pass(IDS.consultant, open, sheet)).rejects.toMatchObject(
      refused('NOT_CONTROLLER'),
    );
  });

  it('does not count a step decided in an earlier cycle', async () => {
    const { sheet } = await newSheet();
    const [, second] = await chain(sheet, { status: 'decided' }, { org: IDS.client, cycle: 2 });
    await fixture.asParty(IDS.contractor, async (tx) => {
      await fixture.grants.grant(
        tx,
        { userId: IDS.user },
        {
          recordType: SHEET,
          recordId: sheet,
          orgId: IDS.consultant,
          grantRole: 'reviewer',
        },
      );
    });

    await expect(pass(IDS.consultant, second, sheet)).rejects.toMatchObject(
      refused('NOT_CONTROLLER'),
    );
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
    ['open step', "v_step.status IS DISTINCT FROM 'open'", 'false', { status: 'pending' as const }],
    ['cycle', 'AND d.cycle = v_step.cycle', '', 'earlier-cycle'],
    ['one organisation', '<> 1 OR', '< 1 OR', { org: [IDS.consultant, IDS.client] }],
  ])('mutation: without the %s check the refusal is gone', async (_name, from, to, shape) => {
    const { sheet } = await newSheet();
    let step: string;
    let caller: string = IDS.contractor;
    if (shape === 'earlier-cycle') {
      [, step] = await chain(sheet, { status: 'decided' }, { org: IDS.client, cycle: 2 });
      caller = IDS.consultant;
      await fixture.asParty(IDS.contractor, async (tx) => {
        await fixture.grants.grant(
          tx,
          { userId: IDS.user },
          {
            recordType: SHEET,
            recordId: sheet,
            orgId: IDS.consultant,
            grantRole: 'reviewer',
          },
        );
      });
    } else {
      [step] = await chain(sheet, shape as Step);
    }
    await withMutation(from, to, async () => {
      await expect(pass(caller, step, sheet)).resolves.toMatchObject({ grantRole: 'reviewer' });
    });
    await expect(pass(caller, step, sheet)).rejects.toHaveProperty('reason');
  });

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
});
