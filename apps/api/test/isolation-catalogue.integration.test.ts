import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';
import { DEFINER_REGISTRY } from './support/isolation/definer-registry.js';
import {
  findIsolationViolations,
  type DefinerEntry,
  type IsolationOptions,
  type IsolationRule,
} from './support/isolation/isolation-fitness.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';
import { findTableClassViolations } from './support/table-class-fitness.js';

// Catalogue rules for tenant isolation on the shared server (L-055). Each case creates one bad
// object in the real migrated schema, shows that the RLS and table-class checkers report nothing,
// expects exactly the violations of the new rule, and removes the object again.

let postgres: MigratedPostgres;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

const run = (sql: string) => postgres.adminPool.query(sql);

async function mutated(setup: string, teardown: string, options: IsolationOptions = {}) {
  await run(setup);
  try {
    const older = [
      ...(await findRlsViolations(postgres.adminPool, REVIEWED_RLS_OPTIONS)),
      ...(await findTableClassViolations(postgres.adminPool)),
    ];
    const found = await findIsolationViolations(postgres.adminPool, options);
    return { older, found: found.map(({ rule, object }) => ({ rule, object })), details: found };
  } finally {
    await run(teardown);
  }
}

interface Mutation {
  readonly name: string;
  readonly setup: string;
  readonly teardown: string;
  readonly expected: readonly (readonly [IsolationRule, string])[];
}

/** A correctly hardened definer; each case below breaks one property of it. */
const definer = (name: string, args = '', path = 'pg_catalog, pg_temp') =>
  `create function public.${name}(${args}) returns void language sql security definer
     set search_path = ${path} as 'select';
   alter function public.${name} owner to pm_migrator;
   revoke all on function public.${name} from public;
   grant execute on function public.${name} to pm_app;`;

const PROBE: DefinerEntry = {
  signature: 'public.probe_definer()',
  owner: 'pm_migrator',
  callers: ['pm_app'],
  reason: 'probe',
};
const listed = { definers: [...DEFINER_REGISTRY, PROBE] };
const DROP_PROBE = 'drop function public.probe_definer';

const MUTATIONS: readonly Mutation[] = [
  {
    name: 'a single-column foreign key between tenant-owned tables',
    setup: `alter table public.attachments add column probe_id uuid
              constraint probe_fk references public.projects (id)`,
    teardown: 'alter table public.attachments drop column probe_id',
    expected: [['foreign-key-without-tenant', 'public.attachments.probe_fk']],
  },
  {
    name: 'a composite foreign key whose tenant columns are not matched to each other',
    setup: `alter table public.projects add constraint probe_uq unique (id, tenant_id);
            alter table public.attachments add column probe_id uuid;
            alter table public.attachments add constraint probe_fk
              foreign key (tenant_id, probe_id) references public.projects (id, tenant_id)`,
    teardown: `alter table public.attachments drop column probe_id;
               alter table public.projects drop constraint probe_uq`,
    expected: [['foreign-key-without-tenant', 'public.attachments.probe_fk']],
  },
  {
    name: 'TRUNCATE granted to the runtime role',
    setup: 'grant truncate on public.projects to pm_app',
    teardown: 'revoke truncate on public.projects from pm_app',
    expected: [['dangerous-relation-privilege', 'public.projects']],
  },
  {
    name: 'REFERENCES granted on one column',
    setup: 'grant references (id) on public.projects to pm_app',
    teardown: 'revoke references (id) on public.projects from pm_app',
    expected: [['dangerous-relation-privilege', 'public.projects']],
  },
  {
    name: 'TRIGGER granted to PUBLIC',
    setup: 'grant trigger on public.projects to public',
    teardown: 'revoke trigger on public.projects from public',
    expected: [['dangerous-relation-privilege', 'public.projects']],
  },
  {
    name: 'TRUNCATE reached through a role membership that does not inherit',
    setup: `create role probe_group nologin;
            grant truncate on public.projects to probe_group;
            grant probe_group to pm_app with inherit false`,
    teardown: `revoke truncate on public.projects from probe_group; drop role probe_group`,
    expected: [['dangerous-relation-privilege', 'public.projects']],
  },
  {
    name: 'a materialised view readable by the runtime role',
    setup: `create materialized view public.probe_mv as select name from public.projects;
            grant select on public.probe_mv to pm_app`,
    teardown: 'drop materialized view public.probe_mv',
    expected: [['materialised-view-readable', 'public.probe_mv']],
  },
  {
    name: 'a readable view without security_invoker',
    setup: `create view public.probe_view as select name from public.projects;
            grant select on public.probe_view to pm_app`,
    teardown: 'drop view public.probe_view',
    expected: [['view-without-security-invoker', 'public.probe_view']],
  },
  {
    name: 'a foreign table granted to the runtime role',
    setup: `create foreign data wrapper probe_fdw;
            create server probe_server foreign data wrapper probe_fdw;
            create foreign table public.probe_remote (tenant_id uuid) server probe_server;
            grant select on public.probe_remote to pm_app`,
    teardown: 'drop foreign data wrapper probe_fdw cascade',
    expected: [['foreign-table-granted', 'public.probe_remote']],
  },
  {
    name: 'a sequence the runtime role can rewind',
    setup: 'grant update on sequence public.outbox_event_seq_seq to pm_app',
    teardown: 'revoke update on sequence public.outbox_event_seq_seq from pm_app',
    expected: [['sequence-privilege', 'public.outbox_event_seq_seq']],
  },
  {
    name: 'a grant on the allow-listed table without RLS',
    setup: 'grant select on public.identity_tenant to pm_app',
    teardown: 'revoke select on public.identity_tenant from pm_app',
    expected: [['allowlisted-table-granted', 'public.identity_tenant']],
  },
  {
    name: 'a column grant on the allow-listed table',
    setup: 'grant update (tenant_id) on public.identity_tenant to pm_relay',
    teardown: 'revoke update (tenant_id) on public.identity_tenant from pm_relay',
    expected: [['allowlisted-table-granted', 'public.identity_tenant']],
  },
  {
    name: 'a default privilege that would grant every new table',
    setup: `alter default privileges for role pm_migrator in schema public
              grant select on tables to pm_app`,
    teardown: `alter default privileges for role pm_migrator in schema public
                 revoke select on tables from pm_app`,
    expected: [['default-privilege-grant', 'tables created by pm_migrator in public']],
  },
  {
    name: 'an unlisted definer with no pinned search_path and PUBLIC execute',
    setup: `create function public.probe_definer() returns void language sql security definer
              as 'select'`,
    teardown: DROP_PROBE,
    expected: [
      ['definer-public-execute', 'public.probe_definer()'],
      ['definer-search-path', 'public.probe_definer()'],
      ['definer-unlisted', 'public.probe_definer()'],
    ],
  },
  {
    name: 'an unlisted definer that is otherwise hardened',
    setup: definer('probe_definer'),
    teardown: DROP_PROBE,
    expected: [['definer-unlisted', 'public.probe_definer()']],
  },
  {
    name: 'a runtime role that owns an object',
    setup: `create type public.probe_kind as enum ('a'); alter type public.probe_kind owner to pm_app`,
    teardown: 'drop type public.probe_kind',
    expected: [['runtime-role-owns-object', 'type public.probe_kind']],
  },
  {
    name: 'a runtime role with BYPASSRLS',
    setup: 'alter role pm_app bypassrls',
    teardown: 'alter role pm_app nobypassrls',
    expected: [['runtime-role-privileged', 'pm_app']],
  },
  {
    name: 'a runtime role that can become a superuser through membership',
    setup: `create role probe_super superuser nologin;
            grant probe_super to pm_relay with inherit false`,
    teardown: 'drop role probe_super',
    expected: [['runtime-role-privileged', 'pm_relay']],
  },
  {
    name: 'a runtime role that may create objects in a schema',
    setup: 'grant create on schema public to pm_app',
    teardown: 'revoke create on schema public from pm_app',
    expected: [['runtime-role-can-create', 'public']],
  },
];

describe('isolation fitness: the real schema', () => {
  it('has no violation', async () => {
    await expect(findIsolationViolations(postgres.adminPool)).resolves.toEqual([]);
  });
});

describe('isolation fitness: each rule fires where the older checkers stay silent', () => {
  it.each(MUTATIONS)('flags $name', async ({ setup, teardown, expected }) => {
    const { older, found } = await mutated(setup, teardown);

    expect(older).toEqual([]);
    expect(found).toEqual(expected.map(([rule, object]) => ({ rule, object })));
  });

  it('is clean again after every mutation was removed', async () => {
    await expect(findIsolationViolations(postgres.adminPool)).resolves.toEqual([]);
  });
});

describe('isolation fitness: a listed definer must match its registry row', () => {
  const object = PROBE.signature;

  it('accepts a hardened definer that matches its row', async () => {
    const { found } = await mutated(definer('probe_definer'), DROP_PROBE, listed);

    expect(found).toEqual([]);
  });

  it.each([
    [
      'has no pinned search_path',
      'alter function public.probe_definer reset search_path',
      'definer-search-path',
    ],
    [
      'searches pg_temp before other schemas',
      'alter function public.probe_definer set search_path = pg_temp, pg_catalog',
      'definer-search-path',
    ],
    [
      'is executable by PUBLIC',
      'grant execute on function public.probe_definer to public',
      'definer-public-execute',
    ],
    [
      'has an extra caller',
      'grant execute on function public.probe_definer to pm_relay',
      'definer-callers-mismatch',
    ],
    [
      'lost a listed caller',
      'revoke execute on function public.probe_definer from pm_app',
      'definer-callers-mismatch',
    ],
    [
      'changed owner',
      'alter function public.probe_definer owner to current_user',
      'definer-owner-mismatch',
    ],
  ] as const)('flags a definer that %s', async (_label, breakage, rule) => {
    const { older, found } = await mutated(
      `${definer('probe_definer')} ${breakage}`,
      DROP_PROBE,
      listed,
    );

    expect(older).toEqual([]);
    expect(found).toEqual([{ rule, object }]);
  });

  it('flags a definer that takes a tenant argument', async () => {
    const signature = 'public.probe_definer(uuid)';
    const { found } = await mutated(definer('probe_definer', 'p_tenant_id uuid'), DROP_PROBE, {
      definers: [...DEFINER_REGISTRY, { ...PROBE, signature }],
    });

    expect(found).toEqual([{ rule: 'definer-tenant-argument', object: signature }]);
  });

  it('flags a registry row whose function does not exist', async () => {
    const found = await findIsolationViolations(postgres.adminPool, listed);

    expect(found.map(({ rule, object: name }) => ({ rule, name }))).toEqual([
      { rule: 'definer-registry-stale', name: object },
    ]);
  });

  it('rejects a registry row without a reason', async () => {
    await expect(
      findIsolationViolations(postgres.adminPool, { definers: [{ ...PROBE, reason: ' ' }] }),
    ).rejects.toThrow(/needs a reason/);
  });
});

describe('isolation fitness: guards against a vacuous pass', () => {
  it('flags a declared runtime role that does not exist', async () => {
    const found = await findIsolationViolations(postgres.adminPool, {
      runtimeRoles: ['pm_app', 'pm_ghost'],
    });

    expect(found.map(({ rule, object }) => ({ rule, object }))).toEqual([
      { rule: 'runtime-role-missing', object: 'pm_ghost' },
    ]);
  });

  it('flags an allow-list entry whose table does not exist', async () => {
    const found = await findIsolationViolations(postgres.adminPool, {
      noRlsTables: { 'public.identity_tenant': 'x', 'public.ghost': 'x' },
    });

    expect(found.map(({ rule, object }) => ({ rule, object }))).toEqual([
      { rule: 'allowlisted-table-missing', object: 'public.ghost' },
    ]);
  });

  it('names the object and the fix in every message', async () => {
    const { details } = await mutated(
      'grant truncate on public.projects to pm_app',
      'revoke truncate on public.projects from pm_app',
    );

    expect(details[0]?.detail).toBe(
      'pm_app holds TRUNCATE: REVOKE TRUNCATE ON public.projects FROM pm_app',
    );
  });
});
