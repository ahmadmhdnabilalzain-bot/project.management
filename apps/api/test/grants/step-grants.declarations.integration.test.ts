import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type GrantsFixture, startGrantsFixture } from './grants-fixture.js';
import { sampleReviewSql, SHEET, SHEET_REVISION } from './sample-review.js';

// Every refusal of public.grt_declare_child_table, grt_declare_record_parent and the shape check
// they share (P-GRT2). Each case bends one thing of a valid part table inside a rolled-back
// transaction.

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  await fixture.postgres.adminPool.query(await sampleReviewSql());
});

afterAll(async () => {
  await fixture.stop();
});

const GRANT_RULE = `exists (select 1 from record_party_grant g
  where g.record_type = '${SHEET}' and g.record_id = grt_case.sheet_id)`;

const OTHER_TYPE = GRANT_RULE.replace(SHEET, 'sample_other');
const OTHER_COLUMN = GRANT_RULE.replace('grt_case.sheet_id', 'grt_case.id');

const VALID = [
  `create table grt_case (id uuid primary key, tenant_id uuid not null, project_id uuid not null,
     sheet_id uuid not null, constraint grt_case_fk foreign key (tenant_id, project_id, sheet_id)
     references grt_sample_sheet (tenant_id, project_id, id))`,
  'alter table grt_case enable row level security',
  'alter table grt_case force row level security',
  'create policy tenant_project_scope on grt_case using (true)',
  `create policy grt_record_grant on grt_case as restrictive
     using (${GRANT_RULE}) with check (${GRANT_RULE})`,
];

const DECLARE = `select public.grt_declare_child_table('grt_case', '${SHEET}', 'sheet_id')`;

async function declare(changes: readonly string[], call = DECLARE): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query('begin');
    for (const statement of [...VALID, ...changes, call]) {
      await client.query(statement);
    }
  } finally {
    await client.query('rollback');
    client.release();
  }
}

const policy = (using: string, check: string): string[] => [
  'drop policy grt_record_grant on grt_case',
  `create policy grt_record_grant on grt_case as restrictive using (${using}) with check (${check})`,
];

describe('grt_declare_child_table', () => {
  it('accepts the valid part every case below bends', async () => {
    await expect(declare([])).resolves.toBeUndefined();
  });

  it.each<[string, readonly string[], RegExp]>([
    ['no forced row security', ['alter table grt_case no force row level security'], /forced/],
    ['no row security', ['alter table grt_case disable row level security'], /forced/],
    ['a nullable parent column', ['alter table grt_case alter sheet_id drop not null'], /NOT NULL/],
    ['no id column', ['alter table grt_case drop id'], /NOT NULL uuid columns/],
    ['no foreign key', ['alter table grt_case drop constraint grt_case_fk'], /needs a foreign key/],
    [
      'a foreign key without the project',
      [
        'alter table grt_case drop constraint grt_case_fk',
        'alter table grt_sample_sheet add unique (tenant_id, id)',
        `alter table grt_case add foreign key (tenant_id, sheet_id)
           references grt_sample_sheet (tenant_id, id)`,
      ],
      /needs a foreign key/,
    ],
    [
      'rows already in it',
      [
        `alter table grt_case drop constraint grt_case_fk`,
        `alter table grt_case add constraint grt_case_fk foreign key (tenant_id, project_id, sheet_id)
           references grt_sample_sheet (tenant_id, project_id, id) not valid`,
        'alter table grt_case disable trigger all',
        'insert into grt_case values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid())',
        'alter table grt_case enable trigger all',
      ],
      /already holds rows/,
    ],
    ['no scope policy', ['drop policy tenant_project_scope on grt_case'], /tenant_project_scope/],
    [
      'a permissive grant policy',
      [
        'drop policy grt_record_grant on grt_case',
        `create policy grt_record_grant on grt_case using (${GRANT_RULE}) with check (${GRANT_RULE})`,
      ],
      /RESTRICTIVE grt_record_grant/,
    ],
    ['a read rule that asks nothing', policy('true', GRANT_RULE), /RESTRICTIVE grt_record_grant/],
    ['a write rule that asks nothing', policy(GRANT_RULE, 'true'), /RESTRICTIVE grt_record_grant/],
    // One condition of one side at a time: each of the four is checked on its own.
    ['a read rule on another record type', policy(OTHER_TYPE, GRANT_RULE), /grt_record_grant/],
    ['a write rule on another record type', policy(GRANT_RULE, OTHER_TYPE), /grt_record_grant/],
    ['a read rule on another column', policy(OTHER_COLUMN, GRANT_RULE), /grt_record_grant/],
    ['a write rule on another column', policy(GRANT_RULE, OTHER_COLUMN), /grt_record_grant/],
    ['been declared once', [DECLARE], /already declared/],
  ])('refuses a part with %s', async (_name, changes, message) => {
    await expect(declare(changes)).rejects.toThrow(message);
  });

  it.each([
    ['an unknown parent type', 'sample_unknown', 'sheet_id', /not a declared GRT table/],
    ['the tenant as parent column', SHEET, 'tenant_id', /NOT NULL uuid columns/],
  ])('refuses %s', async (_name, parent, column, message) => {
    await expect(
      declare([], `select public.grt_declare_child_table('grt_case', '${parent}', '${column}')`),
    ).rejects.toThrow(message);
  });
});

describe('grt_declare_record_parent', () => {
  it.each([
    ['an unknown record type', 'sample_unknown', SHEET, /two declared record types/],
    ['an unknown parent type', SHEET_REVISION, 'sample_unknown', /two declared record types/],
    ['a record as its own parent', SHEET, SHEET, /two declared record types/],
    ['a second parent', SHEET_REVISION, SHEET, /already has a parent/],
  ])('refuses %s', async (_name, type, parent, message) => {
    await expect(
      declare([], `select public.grt_declare_record_parent('${type}', '${parent}', 'sheet_id')`),
    ).rejects.toThrow(message);
  });
});

describe('the declaration functions', () => {
  it.each([
    'public.grt_check_part_of(regclass, regclass, text)',
    'public.grt_declare_child_table(regclass, text, text)',
    'public.grt_declare_record_parent(text, text, text)',
  ])('keep %s from the application and from everyone', async (signature) => {
    const { rows } = await fixture.postgres.adminPool.query(
      `select has_function_privilege('pm_app', $1, 'execute') as app,
         exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
           where p.oid = $1::regprocedure and a.grantee = 0) as everyone`,
      [signature],
    );

    expect(rows).toEqual([{ app: false, everyone: false }]);
  });
});
