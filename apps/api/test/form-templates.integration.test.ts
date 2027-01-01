import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// M18-3a, FS-4 storage: form templates, their drafts, published versions and version counters.

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const SECOND_PROJECT = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const OTHER_PROJECT = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
const USER = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';
const HASH = 'a'.repeat(64);
const ORG = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0';
const OTHER_ORG = 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0';
const TABLES = ['form_definition', 'form_version_draft', 'form_version', 'form_version_counter'];

let postgres: MigratedPostgres;
let database: Database;
let sequence = 0;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  const { adminPool } = postgres;
  await adminPool.query(`insert into tenants (id, name) values ($1, 'A'), ($2, 'B')`, [
    TENANT,
    OTHER,
  ]);
  await adminPool.query(
    `insert into projects (id, tenant_id, name, code) values
       ($1, $4, 'One', 'ONE'), ($2, $4, 'Two', 'TWO'), ($3, $5, 'Theirs', 'THR')`,
    [PROJECT, SECOND_PROJECT, OTHER_PROJECT, TENANT, OTHER],
  );
  await adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values
       ($1, $3, 'Host', '{developer}'), ($2, $4, 'Theirs', '{developer}')`,
    [ORG, OTHER_ORG, TENANT, OTHER],
  );
  database = postgres.createAppDatabase(2);
});

afterAll(async () => {
  await postgres.stop();
});

const run = async (statement: SQL, tenant = TENANT): Promise<Record<string, unknown>[]> =>
  database.withTenant(tenant, async (tx) => (await tx.execute(statement)).rows);

/** The constraint or SQLSTATE a statement is refused with. Fails when it succeeds. */
async function refusal(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    // Drizzle wraps the driver error as `cause`.
    const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
    const { constraint, code } = cause as { constraint?: string; code?: string };
    return constraint ?? code ?? String(cause);
  }
  throw new Error('expected the statement to be refused');
}

const asSuperuser = (text: string, values: unknown[] = []) =>
  refusal(postgres.adminPool.query(text, values));

async function definition(
  tenant = TENANT,
  key?: string,
  owner = tenant === TENANT ? ORG : OTHER_ORG,
): Promise<string> {
  sequence += 1;
  const rows = await run(
    sql`insert into form_definition (tenant_id, owner_org_id, owner_is_host, key, kind, origin, created_by)
        values (${tenant}, ${owner}, true, ${key ?? `quality.form_${String(sequence)}`}, 'checklist',
          'tenant', ${USER})
        returning id`,
    tenant,
  );
  return String(rows[0]?.['id']);
}

interface VersionInput {
  readonly number?: number;
  readonly project?: string | null;
  readonly status?: string;
  readonly derivedFrom?: string;
}

const insertVersion = (definitionId: string, input: VersionInput = {}): SQL => sql`
  insert into form_version (tenant_id, definition_id, project_id, number, status, document,
    document_sha256, dsl_schema, derived_from_version_id, published_by)
  values (${TENANT}, ${definitionId}, ${input.project ?? null}, ${input.number ?? 1},
    ${input.status ?? 'published'}, ${'{"schema":1}'}::jsonb, ${HASH}, 1,
    ${input.derivedFrom ?? null}, ${USER})
  returning id`;

async function version(definitionId: string, input: VersionInput = {}): Promise<string> {
  const rows = await run(insertVersion(definitionId, input));
  return String(rows[0]?.['id']);
}

const retire = (id: string): SQL =>
  sql`update form_version set status = 'retired', retired_at = now(), retired_by = ${USER}
      where id = ${id}`;
const revoke = (id: string): SQL =>
  sql`update form_version set status = 'revoked', revoked_at = now(), revoked_by = ${USER},
      status_reason = 'A safety item is missing' where id = ${id}`;

describe('form template storage (TEN)', () => {
  it('shows a tenant nothing of another tenant and lets it write nothing there', async () => {
    const id = await definition();
    await version(id);
    await run(sql`insert into form_version_draft (tenant_id, definition_id, document, updated_by)
                  values (${TENANT}, ${id}, '{}'::jsonb, ${USER})`);
    await run(sql`insert into form_version_counter (tenant_id, definition_id, next_number)
                  values (${TENANT}, ${id}, 2)`);
    for (const table of TABLES) {
      const own = await run(sql.raw(`select 1 from ${table}`));
      const theirs = await run(sql.raw(`select 1 from ${table}`), OTHER);
      expect([table, own.length > 0, theirs.length]).toEqual([table, true, 0]);
    }
    const forged = run(
      sql`insert into form_definition (tenant_id, owner_org_id, owner_is_host, key, kind, origin)
          values (${TENANT}, ${ORG}, true, 'quality.forged', 'checklist', 'tenant')`,
      OTHER,
    );
    expect(await refusal(forged)).toBe('42501');
  });

  it('keeps a definition key unique within a tenant, not across tenants', async () => {
    await definition(TENANT, 'quality.wir.rebar');
    await definition(OTHER, 'quality.wir.rebar');
    expect(await refusal(definition(TENANT, 'quality.wir.rebar'))).toBe('form_definition_key_uq');
  });

  it.each([
    ['form_definition_key_valid', 'Quality', 'checklist', 'tenant'],
    ['form_definition_kind_valid', 'quality.a', 'Check List', 'tenant'],
    ['form_definition_origin_valid', 'quality.b', 'checklist', 'imported'],
  ])('refuses a definition that breaks %s', async (constraint, key, kind, origin) => {
    const insert =
      run(sql`insert into form_definition (tenant_id, owner_org_id, owner_is_host, key, kind, origin)
                           values (${TENANT}, ${ORG}, true, ${key}, ${kind}, ${origin})`);
    expect(await refusal(insert)).toBe(constraint);
  });

  it('gives every definition an owning organisation of its own tenant', async () => {
    expect(await refusal(definition(TENANT, 'quality.foreign', OTHER_ORG))).toBe(
      'form_definition_owner_fk',
    );
    const ownerless = run(sql`insert into form_definition (tenant_id, owner_is_host, key, kind,
        origin) values (${TENANT}, true, 'quality.ownerless', 'checklist', 'tenant')`);
    expect(await refusal(ownerless)).toBe('23502');
    const unsaid = run(sql`insert into form_definition (tenant_id, owner_org_id, key, kind, origin)
        values (${TENANT}, ${ORG}, 'quality.unsaid', 'checklist', 'tenant')`);
    expect(await refusal(unsaid)).toBe('23502');
  });

  it('holds one draft for the tenant and one for each project', async () => {
    const id = await definition();
    const draft = (project: string | null): Promise<unknown> =>
      run(sql`insert into form_version_draft (tenant_id, definition_id, project_id, document)
              values (${TENANT}, ${id}, ${project}, '{}'::jsonb)`);
    await draft(null);
    await draft(PROJECT);
    expect(await refusal(draft(null))).toBe('form_version_draft_scope_uq');
    expect(await refusal(draft(PROJECT))).toBe('form_version_draft_scope_uq');
    expect(await refusal(draft(OTHER_PROJECT))).toBe('form_version_draft_project_fk');
  });

  it('numbers versions once per scope', async () => {
    const id = await definition();
    await version(id, { number: 1 });
    await version(id, { number: 1, project: PROJECT });
    await version(id, { number: 1, project: SECOND_PROJECT });
    expect(await refusal(version(id, { number: 1 }))).toBe('form_version_number_uq');
    expect(await refusal(version(id, { number: 1, project: PROJECT }))).toBe(
      'form_version_number_uq',
    );
    expect(await refusal(version(id, { number: 0 }))).toBe('form_version_number_positive');
  });

  it('ties a version to a definition, a project and an ancestor of its own tenant and form', async () => {
    const id = await definition();
    const theirs = await definition(OTHER);
    const foreignBase = await version(await definition());
    expect(await refusal(version(theirs))).toBe('form_version_definition_fk');
    expect(await refusal(version(id, { project: OTHER_PROJECT }))).toBe('form_version_project_fk');
    expect(await refusal(version(id, { derivedFrom: foreignBase }))).toBe(
      'form_version_derived_fk',
    );
    const base = await version(id);
    await version(id, { project: PROJECT, derivedFrom: base });
  });

  it('is born published, with no status history', async () => {
    const id = await definition();
    expect(await refusal(version(id, { status: 'retired' }))).toBe('form_version_born_published');
    const explained = run(sql`insert into form_version (tenant_id, definition_id, number, document,
        document_sha256, dsl_schema, status_reason)
      values (${TENANT}, ${id}, 1, '{}'::jsonb, ${HASH}, 1, 'born with a reason')`);
    expect(await refusal(explained)).toBe('form_version_born_published');
  });

  it('gives the application no way to rewrite or delete a published version', async () => {
    const id = await version(await definition());
    for (const statement of [
      sql`update form_version set document = '{}'::jsonb where id = ${id}`,
      sql`update form_version set number = 9 where id = ${id}`,
      sql`delete from form_version where id = ${id}`,
    ]) {
      expect(await refusal(run(statement))).toBe('42501');
    }
  });

  it('refuses the same from the owner of the database, by trigger', async () => {
    const id = await version(await definition());
    for (const text of [
      `update form_version set document = '{}'::jsonb where id = $1`,
      `update form_version set document_sha256 = repeat('b', 64) where id = $1`,
      `update form_version set published_at = now() where id = $1`,
      `update form_version set seed_version = 2 where id = $1`,
      `delete from form_version where id = $1`,
    ]) {
      expect(await asSuperuser(text, [id])).toBe('form_version_immutable');
    }
    expect(await asSuperuser('truncate form_version cascade')).toBe('form_version_immutable');
  });

  it('retires, then revokes, and never goes back', async () => {
    const id = await version(await definition());
    await run(retire(id));
    expect(await refusal(run(retire(id)))).toBe('form_version_transition');
    const back = sql`update form_version set status = 'published', retired_at = null,
                     retired_by = null where id = ${id}`;
    expect(await refusal(run(back))).toBe('form_version_transition');
    await run(revoke(id));
    expect(await refusal(run(revoke(id)))).toBe('form_version_transition');
    expect(await refusal(run(retire(id)))).toBe('form_version_transition');
  });

  it('keeps the retirement on record when a retired version is revoked', async () => {
    const id = await version(await definition());
    await run(retire(id));
    const erase = sql`update form_version set status = 'revoked', retired_at = null,
      retired_by = null, revoked_at = now(), revoked_by = ${USER}, status_reason = 'x'
      where id = ${id}`;
    expect(await refusal(run(erase))).toBe('form_version_transition');
  });

  it('lets a revocation neither invent a retirement nor rewrite one', async () => {
    const revokeWith = (id: string, extra: SQL): SQL =>
      sql`update form_version set status = 'revoked', revoked_at = now(), revoked_by = ${USER},
          status_reason = 'x', ${extra} where id = ${id}`;
    const published = await version(await definition());
    const invented = run(revokeWith(published, sql`retired_at = now(), retired_by = ${USER}`));
    expect(await refusal(invented)).toBe('form_version_transition');

    const retired = await version(await definition());
    await run(retire(retired));
    const rewritten = run(revokeWith(retired, sql`retired_by = ${OTHER_ORG}`));
    expect(await refusal(rewritten)).toBe('form_version_transition');
  });

  it('stamps the retirement and revocation times itself', async () => {
    const id = await version(await definition());
    const backdated = '2001-01-01T00:00:00Z';
    const times = async (): Promise<boolean> =>
      (
        await run(sql`select (retired_at > now() - interval '1 minute'
            and coalesce(revoked_at, now()) > now() - interval '1 minute') as recent
          from form_version where id = ${id}`)
      )[0]?.['recent'] === true;
    await run(sql`update form_version set status = 'retired', retired_at = ${backdated},
                  retired_by = ${USER} where id = ${id}`);
    expect(await times()).toBe(true);
    await run(sql`update form_version set status = 'revoked', revoked_at = ${backdated},
                  revoked_by = ${USER}, status_reason = 'x' where id = ${id}`);
    expect(await times()).toBe(true);
  });

  it.each([
    ['change a definition', 'update form_definition set key = key'],
    [
      'move a definition to another owner',
      'update form_definition set owner_org_id = owner_org_id',
    ],
    ['move a draft to another form', 'update form_version_draft set definition_id = definition_id'],
    ['move a draft to another project', 'update form_version_draft set project_id = project_id'],
    ['delete a counter', 'delete from form_version_counter'],
    ['delete a definition', 'delete from form_definition'],
  ])('gives the application no way to %s', async (_name, statement) => {
    expect(await refusal(run(sql.raw(statement)))).toBe('42501');
  });

  it('has every key and unique constraint the design relies on', async () => {
    const { rows } = await postgres.adminPool.query<{ name: string }>(
      `select conname as name from pg_constraint
         where conrelid = any($1::regclass[]) and contype in ('p', 'u', 'f', 'c')
       union all
       select indexname from pg_indexes
         where tablename = any($1::text[]) and indexname = 'form_version_seed_uq'`,
      [TABLES],
    );
    expect(rows.map((row) => row.name).sort()).toEqual([
      'form_definition_key_uq',
      'form_definition_key_valid',
      'form_definition_kind_valid',
      'form_definition_origin_valid',
      'form_definition_owner_fk',
      'form_definition_pkey',
      'form_definition_row_version_positive',
      'form_definition_tenant_id_tenants_id_fk',
      'form_definition_tenant_id_uq',
      'form_version_counter_definition_fk',
      'form_version_counter_next_positive',
      'form_version_counter_project_fk',
      'form_version_counter_scope_uq',
      'form_version_counter_tenant_id_tenants_id_fk',
      'form_version_definition_fk',
      'form_version_derived_fk',
      'form_version_document_size',
      'form_version_draft_definition_fk',
      'form_version_draft_derived_fk',
      'form_version_draft_document_size',
      'form_version_draft_pkey',
      'form_version_draft_project_fk',
      'form_version_draft_row_version_positive',
      'form_version_draft_scope_uq',
      'form_version_draft_tenant_id_tenants_id_fk',
      'form_version_dsl_schema_positive',
      'form_version_hash_valid',
      'form_version_number_positive',
      'form_version_number_uq',
      'form_version_pkey',
      'form_version_project_fk',
      'form_version_reason_length',
      'form_version_retired_recorded',
      'form_version_revoked_recorded',
      'form_version_seed_uq',
      'form_version_seed_version_positive',
      'form_version_status_valid',
      'form_version_tenant_definition_id_uq',
      'form_version_tenant_id_tenants_id_fk',
      'form_version_tenant_id_uq',
    ]);
  });

  it('seeds a shipped version of a definition once', async () => {
    const id = await definition();
    const seeded = (number: number): Promise<unknown> =>
      run(sql`insert into form_version (tenant_id, definition_id, number, document,
          document_sha256, dsl_schema, seed_version)
        values (${TENANT}, ${id}, ${number}, '{}'::jsonb, ${HASH}, 1, 3)`);
    await seeded(1);
    expect(await refusal(seeded(2))).toBe('form_version_seed_uq');
  });

  it('records who and when for each status, and why for a revocation', async () => {
    const id = await version(await definition());
    const bare = sql`update form_version set status = 'retired' where id = ${id}`;
    expect(await refusal(run(bare))).toBe('form_version_retired_recorded');
    const unexplained = sql`update form_version set status = 'revoked', revoked_at = now(),
      revoked_by = ${USER} where id = ${id}`;
    expect(await refusal(run(unexplained))).toBe('form_version_revoked_recorded');
    await run(revoke(id));
  });

  it('keeps one forward-only counter per scope', async () => {
    const id = await definition();
    const counter = (project: string | null): SQL =>
      sql`insert into form_version_counter (tenant_id, definition_id, project_id, next_number)
          values (${TENANT}, ${id}, ${project}, 3)`;
    await run(counter(null));
    await run(counter(PROJECT));
    expect(await refusal(run(counter(null)))).toBe('form_version_counter_scope_uq');
    const rewind = sql`update form_version_counter set next_number = 1
                       where definition_id = ${id}`;
    expect(await refusal(run(rewind))).toBe('form_version_counter_forward_only');
  });
});
