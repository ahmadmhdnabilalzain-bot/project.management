import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TableClass } from '../../src/platform/database/table-classes.js';
import { startMigratedPostgres, type MigratedPostgres } from '../support/migrated-postgres.js';
import { findGrantRoleViolations } from '../support/grant-fitness.js';
import { DEFINER_REGISTRY } from '../support/isolation/definer-registry.js';
import { findIsolationViolations } from '../support/isolation/isolation-fitness.js';
import { REVIEWED_TABLE_CLASSES } from '../support/reviewed-table-classes.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from '../support/rls-fitness.js';
import { findTableClassViolations } from '../support/table-class-fitness.js';
import { RLS_POLICY_ALLOWLIST } from '../support/rls-policy-allowlist.js';
import { sampleTableMigrationSql, SAMPLE_RECORD_TYPE, SAMPLE_TABLE } from './sample-grt-table.js';

// The GRT fitness rules and the definer-function rules against the live migrated schema, against
// the sample GRT table declared through the helper, and against deliberately bad tables and
// functions to prove each rule fires (a rule that never fails proves nothing).

let postgres: MigratedPostgres;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

const rules = (violations: { rule: string }[]) =>
  [...new Set(violations.map((v) => v.rule))].sort();

describe('the real schema, before any GRT table exists', () => {
  it('has no table-class, RLS, definer-function or definer-role violation', async () => {
    expect(await findTableClassViolations(postgres.adminPool)).toEqual([]);
    expect(await findRlsViolations(postgres.adminPool, REVIEWED_RLS_OPTIONS)).toEqual([]);
    expect(await findIsolationViolations(postgres.adminPool)).toEqual([]);
    expect(await findGrantRoleViolations(postgres.adminPool)).toEqual([]);
  });

  it('registers the grant store as class WSH and gives pm_app no write privilege on it', async () => {
    expect(REVIEWED_TABLE_CLASSES['public.record_party_grant']).toBe('WSH');
    const { rows } = await postgres.adminPool.query<{ privilege_type: string }>(
      `select privilege_type from information_schema.table_privileges
        where grantee = 'pm_app' and table_name = 'record_party_grant' order by 1`,
    );
    expect(rows.map((row) => row.privilege_type)).toEqual(['SELECT']);
  });

  it('keeps a grant function out of reach of PUBLIC and the pooled runtime role cannot call the helper functions', async () => {
    const { rows } = await postgres.adminPool.query<{ proname: string; app: boolean }>(
      `select p.proname, has_function_privilege('pm_app', p.oid, 'EXECUTE') as app
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'pm_grants' order by 1`,
    );
    expect(Object.fromEntries(rows.map((row) => [row.proname, row.app]))).toEqual({
      // The sweeper role alone runs it.
      attachment_status_of_key: false,
      grant_record_access: true,
      grant_step_reviewer_access: true,
      grt_forbid_identity_change: false,
      grt_forbid_parent_change: false,
      grt_record_table: false,
      grt_reject_reused_id: false,
      grt_require_originator: false,
      // The host's two; their helpers are reachable from them alone.
      hand_over_records: true,
      hand_over_types: false,
      held_alone: false,
      may_receive: false,
      heirs: false,
      claims_staying: true,
      records_held_alone: true,
      require_host: false,
      // The named-person grant guard is a trigger; the event function is called by the ingest.
      guard_named_person_grant: false,
      attendance_event_id: false,
      record_attendance_event: true,
      record_manual_attendance: true,
      revoke_grants_of_removed_party: false,
      revoke_record_access: true,
    });
  });
});

describe('the reader rule of the grant store', () => {
  // Every GRT policy reads the store, so dropping or widening this one policy opens all of them.
  it('is a restrictive policy for pm_app that asks for a live participation', async () => {
    const { rows } = await postgres.adminPool.query<{
      permissive: string;
      cmd: string;
      qual: string;
    }>(
      `select permissive, cmd, qual from pg_policies
        where tablename = 'record_party_grant' and policyname = 'grant_live_reader' and roles = '{pm_app}'`,
    );

    expect(rows).toMatchObject([{ permissive: 'RESTRICTIVE', cmd: 'SELECT' }]);
    for (const part of [
      'participants',
      "'active'",
      "'suspended'",
      "access_mode = 'user'",
      'deleted_at IS NULL',
    ]) {
      expect(rows[0]?.qual).toContain(part);
    }
    expect(rows[0]?.qual).not.toMatch(/'invited'|'removed'/);
  });
});

describe('the sample GRT table, declared through the helper', () => {
  const tableClasses = (): Record<string, TableClass> => ({
    ...REVIEWED_TABLE_CLASSES,
    [`public.${SAMPLE_TABLE}`]: 'GRT',
  });

  beforeAll(async () => {
    await postgres.adminPool.query(await sampleTableMigrationSql());
  });

  it('passes every rule when registered as GRT', async () => {
    expect(
      await findTableClassViolations(postgres.adminPool, { tableClasses: tableClasses() }),
    ).toEqual([]);
    expect(
      await findRlsViolations(postgres.adminPool, {
        ...REVIEWED_RLS_OPTIONS,
        tableClasses: tableClasses(),
      }),
    ).toEqual([]);
    expect(await findGrantRoleViolations(postgres.adminPool)).toEqual([]);
  });

  it('is flagged when it is not registered: the declaration is unregistered and the table unclassified', async () => {
    const violations = await findTableClassViolations(postgres.adminPool);

    expect(rules(violations)).toEqual(['grt-declaration-unregistered', 'table-unclassified']);
  });

  it('is flagged when registered as another class: the declaration is unregistered', async () => {
    const violations = await findTableClassViolations(postgres.adminPool, {
      tableClasses: { ...REVIEWED_TABLE_CLASSES, [`public.${SAMPLE_TABLE}`]: 'WSH' },
    });

    expect(rules(violations)).toContain('grt-declaration-unregistered');
  });

  it('refuses to declare a table that already holds rows, which would have no originator', async () => {
    await postgres.adminPool.query(`drop schema if exists grt_rows cascade; create schema grt_rows;
      create table grt_rows.notes (id uuid primary key, tenant_id uuid not null, project_id uuid not null);
      alter table grt_rows.notes enable row level security;
      alter table grt_rows.notes force row level security;
      insert into grt_rows.notes values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid());`);
    try {
      const attempt = postgres.adminPool.query(
        `select public.grt_declare_table('grt_rows.notes'::regclass, 'rows_note')`,
      );

      await expect(attempt).rejects.toMatchObject({ code: 'GR002' });
      await expect(attempt).rejects.toThrow(/already holds rows/);
    } finally {
      await postgres.adminPool.query('drop schema grt_rows cascade');
    }
  });

  it('registers the record type through the trigger and refuses a second declaration', async () => {
    const { rows } = await postgres.adminPool.query<{ table: string | null }>(
      `select pm_grants.grt_record_table($1)::text as "table"`,
      [SAMPLE_RECORD_TYPE],
    );
    expect(rows[0]?.table).toBe(SAMPLE_TABLE);
    await expect(
      postgres.adminPool.query(
        `select public.grt_declare_table('${SAMPLE_TABLE}'::regclass, 'another_type')`,
      ),
    ).rejects.toMatchObject({ code: 'GR002' });
    await expect(
      postgres.adminPool.query(
        `select public.grt_declare_table('record_party_grant'::regclass, '${SAMPLE_RECORD_TYPE}')`,
      ),
    ).rejects.toMatchObject({ code: 'GR002' });
  });
});

// ---------------------------------------------------------------------------------------------
// Probes: a deliberately bad GRT table per rule, in a scratch schema.
// ---------------------------------------------------------------------------------------------

const SCRATCH = 'grt_probe';
const T = `${SCRATCH}.notes`;
const TENANT = `nullif(current_setting('app.tenant_id', true), '')::uuid`;
const PROJECT = `nullif(current_setting('app.project_id', true), '')::uuid`;
const PARTY = `nullif(current_setting('app.party_org_id', true), '')::uuid`;
const SCOPE = `tenant_id = ${TENANT} and project_id = ${PROJECT}`;

/** An independent oracle of the real predicate, written out by hand rather than through the helper. */
const grantExists = (recordType: string, party: string = PARTY) => `exists (
  select 1 from public.record_party_grant g
   where g.tenant_id = notes.tenant_id and g.project_id = notes.project_id
     and g.record_type = '${recordType}' and g.record_id = notes.id and g.org_id = ${party})`;

const MAY_WRITE = '(select public.grt_caller_may_write())';
const writePolicy = {
  insert: `create policy grt_writer_insert on ${T} as restrictive for insert to pm_app with check (${MAY_WRITE});`,
  update: `create policy grt_writer_update on ${T} as restrictive for update to pm_app using (true) with check (${MAY_WRITE});`,
  delete: `create policy grt_writer_delete on ${T} as restrictive for delete to pm_app using (${MAY_WRITE});`,
};
const table = `create table ${T} (id uuid primary key, tenant_id uuid not null, project_id uuid not null);
  alter table ${T} enable row level security;
  alter table ${T} force row level security;
  create policy tenant_project_scope on ${T} as permissive for all to pm_app
    using (${SCOPE}) with check (${SCOPE});
  ${Object.values(writePolicy).join('\n  ')}
  create trigger grt_identity_immutable before update on ${T} for each row
    execute function pm_grants.grt_forbid_identity_change();`;
const restrictive = (using: string, withCheck: string = SCOPE) =>
  `create policy grt_record_grant on ${T} as restrictive for all to pm_app
     using (${using}) with check (${withCheck});`;
const goodRestrictive = restrictive(`${SCOPE} and ${grantExists('probe_note')}`);
const definerPolicy = `create policy grt_definer_scope on ${T} as permissive for select to pm_grant_definer
     using (${SCOPE});`;
const trigger = (deferred = true, type = 'probe_note') =>
  `create constraint trigger grt_originator_required after insert on ${T}
     ${deferred ? 'deferrable initially deferred' : ''} for each row
     execute function pm_grants.grt_require_originator('${type}');`;
const declared = `${table} ${goodRestrictive} ${definerPolicy} ${trigger()}`;

async function probe(
  setup: string,
  tableClasses: Readonly<Record<string, TableClass>> = { [T]: 'GRT' },
) {
  await postgres.adminPool.query(
    `drop schema if exists ${SCRATCH} cascade; create schema ${SCRATCH};`,
  );
  try {
    await postgres.adminPool.query(setup);
    return await findTableClassViolations(postgres.adminPool, {
      tableClasses,
      schemas: [SCRATCH],
      policyAllowlist: RLS_POLICY_ALLOWLIST,
      checkUnclassified: false,
    });
  } finally {
    await postgres.adminPool.query(`drop schema ${SCRATCH} cascade`);
  }
}

describe('GRT fitness: the rules fire on a bad table', () => {
  it('accepts a correct, declared GRT table (so the probes below fail for their stated reason)', async () => {
    expect(await probe(declared)).toEqual([]);
  });

  it.each(Object.entries(writePolicy))(
    'refuses a table without the %s write check, and one whose check is true',
    async (command, policy) => {
      const name = `grt_writer_${command}`;
      const missing = await probe(declared.replace(policy, ''));
      const trivial = await probe(declared.replace(policy, policy.replace(MAY_WRITE, 'true')));

      for (const violations of [missing, trivial]) {
        expect(rules(violations)).toEqual(['grt-write-policy-missing']);
        expect(violations[0]?.detail).toContain(name);
      }
    },
  );

  it('requires the declaration: the originator trigger, deferred, and the definer policy', async () => {
    const noTrigger = await probe(`${table} ${goodRestrictive} ${definerPolicy}`);
    const immediate = await probe(`${table} ${goodRestrictive} ${definerPolicy} ${trigger(false)}`);
    const noDefinerPolicy = await probe(`${table} ${goodRestrictive} ${trigger()}`);
    const wrongRole = await probe(
      `${table} ${goodRestrictive} ${trigger()}
       create policy grt_definer_scope on ${T} as permissive for select to pm_relay using (${SCOPE});`,
    );
    const wrongCommand = await probe(
      `${table} ${goodRestrictive} ${trigger()}
       create policy grt_definer_scope on ${T} as permissive for all to pm_grant_definer using (${SCOPE});`,
    );

    for (const violations of [noTrigger, immediate, noDefinerPolicy, wrongRole, wrongCommand]) {
      expect(rules(violations)).toContain('grt-table-not-declared');
    }
  });

  it.each([
    ['a predicate of true', `true`, SCOPE],
    ['a tenant and project test with no grant check', SCOPE, SCOPE],
    [
      'a grant check for the tenant instead of the party',
      `${SCOPE} and ${grantExists('probe_note', TENANT)}`,
      SCOPE,
    ],
    ['a grant check for another record type', `${SCOPE} and ${grantExists('other_type')}`, SCOPE],
    ['a WITH CHECK of true', `${SCOPE} and ${grantExists('probe_note')}`, `true`],
  ])('refuses a restrictive policy with %s', async (_label, using, withCheck) => {
    const violations = await probe(
      `${table} ${restrictive(using, withCheck)} ${definerPolicy} ${trigger()}`,
    );

    expect(rules(violations)).toEqual(['class-restrictive-policy-trivial']);
  });

  it('requires the restrictive policy under its name and kind, and no other permissive policy', async () => {
    const missing = await probe(`${table} ${definerPolicy} ${trigger()}`);
    const permissiveKind = await probe(
      `${table} ${definerPolicy} ${trigger()}
       create policy grt_record_grant on ${T} as permissive for all to pm_app using (${SCOPE}) with check (${SCOPE});`,
    );
    const extraPermissive = await probe(
      `${declared} create policy extra on ${T} as permissive for select to pm_app using (true);`,
    );

    expect(rules(missing)).toEqual(['class-restrictive-policy-missing']);
    expect(rules(permissiveKind)).toContain('class-restrictive-policy-missing');
    expect(rules(extraPermissive)).toEqual(['class-extra-permissive-policy']);
  });

  it('flags an originator trigger with a condition that was not reviewed', async () => {
    const violations = await probe(
      `${declared}
       drop trigger grt_originator_required on ${T};
       create constraint trigger grt_originator_required after insert on ${T}
         deferrable initially deferred for each row when (new.id is not null)
         execute function pm_grants.grt_require_originator('probe_note');`,
    );

    expect(rules(violations)).toEqual(['grt-table-not-declared']);
    expect(violations[0]?.detail).toContain('not a reviewed exception');
  });

  it('flags a table that carries the originator trigger but is not registered as GRT', async () => {
    const violations = await probe(declared, { [T]: 'WSH' });

    expect(rules(violations)).toContain('grt-declaration-unregistered');
  });
});

// ---------------------------------------------------------------------------------------------
// Definer function rules, the five mutants of ADR-0005 Amendment 1.
// ---------------------------------------------------------------------------------------------

describe('the grant functions in the definer registry', () => {
  it('are the only definers of pm_grants, and none returns a row of another party', async () => {
    const signatures = DEFINER_REGISTRY.map((entry) => entry.signature).filter((signature) =>
      signature.startsWith('pm_grants.'),
    );
    // The step grant names the organisation of the open step, which the caller reads on the step
    // anyway, so that the audit event can name who was let in.
    // The removal of a party is a trigger: nobody can call it.
    const returns: Record<string, string> = {
      // One status of a file in the caller's own tenant and project; no row.
      'pm_grants.attachment_status_of_key(text)': 'text',
      'pm_grants.grant_record_access(text, uuid, uuid, text)': 'boolean',
      // Whether the event made was granted, or null; never a row of anybody.
      'pm_grants.record_attendance_event(uuid, bigint)': 'boolean',
      // The id of the entry just made for the caller's own company.
      'pm_grants.record_manual_attendance(uuid, timestamp with time zone, text, text, uuid, uuid)':
        'uuid',
      'pm_grants.revoke_record_access(text, uuid, uuid)': 'boolean',
      // Counts per record type, to the host of the project only; never an id.
      'pm_grants.claims_staying(uuid, uuid)': 'bigint',
      'pm_grants.records_held_alone(uuid)': 'TABLE(record_type text, records bigint)',
      'pm_grants.hand_over_records(uuid, uuid)': 'TABLE(record_type text, records bigint)',
      // A trigger: nobody can call it, so it returns no row to anyone.
      'pm_grants.revoke_grants_of_removed_party()': 'trigger',
      'pm_grants.grant_step_reviewer_access(uuid, text, uuid)':
        'TABLE(o_org_id uuid, o_changed boolean)',
    };
    expect([...signatures].sort()).toEqual(Object.keys(returns).sort());
    for (const signature of signatures) {
      const { rows } = await postgres.adminPool.query<{ returns: string }>(
        `select pg_get_function_result(to_regprocedure($1)) as returns`,
        [signature],
      );
      expect(rows).toEqual([{ returns: returns[signature] }]);
    }
  });
});

describe('definer role fitness: the rules fire on an unsafe role', () => {
  const PROBE_ROLE = 'grant_probe_role';

  async function probeRole(create: string, privileges: Record<string, readonly string[]> = {}) {
    await postgres.adminPool.query(`drop owned by ${PROBE_ROLE} cascade`).catch(() => undefined);
    await postgres.adminPool.query(`drop role if exists ${PROBE_ROLE}`);
    await postgres.adminPool.query(create);
    try {
      return await findGrantRoleViolations(postgres.adminPool, { role: PROBE_ROLE, privileges });
    } finally {
      await postgres.adminPool.query(`drop owned by ${PROBE_ROLE} cascade`);
      await postgres.adminPool.query(`drop role ${PROBE_ROLE}`);
    }
  }

  it('accepts a NOLOGIN, NOBYPASSRLS role that owns nothing and holds the reviewed privileges', async () => {
    const violations = await probeRole(
      `create role ${PROBE_ROLE} nologin nobypassrls; grant select on public.record_party_grant to ${PROBE_ROLE};`,
      { 'public.record_party_grant': ['SELECT'] },
    );

    expect(violations).toEqual([]);
  });

  it.each([
    ['can log in', `create role ${PROBE_ROLE} login`, 'definer-role-unsafe'],
    [
      'bypasses row-level security',
      `create role ${PROBE_ROLE} nologin bypassrls`,
      'definer-role-unsafe',
    ],
    [
      'owns a table',
      `create role ${PROBE_ROLE} nologin; create table public.probe_owned (id int); alter table public.probe_owned owner to ${PROBE_ROLE};`,
      'definer-role-owns-table',
    ],
    [
      'holds a privilege nobody reviewed',
      `create role ${PROBE_ROLE} nologin; grant select, update on public.record_party_grant to ${PROBE_ROLE};`,
      'definer-role-privileges-wrong',
    ],
    [
      'lacks a reviewed privilege',
      `create role ${PROBE_ROLE} nologin; grant select on public.record_party_grant to ${PROBE_ROLE};`,
      'definer-role-privileges-wrong',
    ],
  ])('flags a role that %s', async (_label, create, rule) => {
    const violations = await probeRole(create, {
      'public.record_party_grant': ['SELECT', 'INSERT'],
    });

    expect(rules(violations)).toContain(rule);
  });

  it('flags a role that does not exist', async () => {
    const violations = await findGrantRoleViolations(postgres.adminPool, { role: 'no_such_role' });

    expect(rules(violations)).toEqual(['definer-role-unsafe']);
  });
});
