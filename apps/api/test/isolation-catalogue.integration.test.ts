import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';
import { DEFINER_REGISTRY } from './support/isolation/definer-registry.js';
import {
  findIsolationViolations,
  type DefinerEntry,
  type IsolationOptions,
} from './support/isolation/isolation-fitness.js';
import { definer, DROP_PROBE, MUTATIONS } from './support/isolation/mutations.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';
import { findTableClassViolations } from './support/table-class-fitness.js';

// Catalogue rules for keeping the companies of one installation apart. Each case creates one bad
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

const PROBE: DefinerEntry = {
  signature: 'public.probe_definer()',
  owner: 'pm_migrator',
  callers: ['pm_app'],
  reason: 'probe',
};
const listed = { definers: [...DEFINER_REGISTRY, PROBE] };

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
      'names pg_temp before the last entry as well',
      'alter function public.probe_definer set search_path = pg_temp, public, pg_temp',
      'definer-search-path',
    ],
    [
      'searches the schema named after the caller',
      'alter function public.probe_definer set search_path = "$user", pg_catalog, pg_temp',
      'definer-search-path',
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

  it('does not mistake a returned column for a tenant argument', async () => {
    const { found } = await mutated(
      `create function public.probe_definer() returns table (tenant_id uuid) language sql
         security definer set search_path = pg_catalog, pg_temp as 'select null::uuid';
       alter function public.probe_definer owner to pm_migrator;
       revoke all on function public.probe_definer from public;
       grant execute on function public.probe_definer to pm_app`,
      DROP_PROBE,
      listed,
    );

    expect(found).toEqual([]);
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

describe('isolation fitness: the advice names the grant to remove', () => {
  const GROUP = 'create role probe_group nologin; grant probe_group to pm_app';
  const DROP_GROUP = 'drop owned by probe_group; drop role probe_group';

  it.each([
    [
      'a table privilege held through a group',
      `${GROUP}; grant truncate on public.participants to probe_group`,
      DROP_GROUP,
      'public.participants',
      'pm_app holds TRUNCATE through probe_group: REVOKE TRUNCATE ON public.participants FROM probe_group',
    ],
    [
      'a column privilege held through a group without INHERIT',
      `${GROUP} with inherit false; grant references (id) on public.participants to probe_group`,
      DROP_GROUP,
      'public.participants',
      'pm_app holds REFERENCES through probe_group: REVOKE REFERENCES ON public.participants FROM probe_group',
    ],
    [
      'a privilege granted to PUBLIC',
      'grant trigger on public.participants to public',
      'revoke trigger on public.participants from public',
      'public.participants',
      'pm_app, pm_attachment_sweeper, pm_auditor, pm_relay, pm_timer, public hold TRIGGER: REVOKE TRIGGER ON public.participants FROM PUBLIC',
    ],
    [
      'CREATE on a schema held through a group',
      `${GROUP}; grant create on schema public to probe_group`,
      DROP_GROUP,
      'public',
      'pm_app holds CREATE through probe_group: REVOKE CREATE ON SCHEMA public FROM probe_group',
    ],
    [
      'a right that comes from a predefined role',
      'grant pg_read_all_data to pm_app',
      'revoke pg_read_all_data from pm_app',
      'public.identity_tenant',
      'pm_app holds SELECT through pg_read_all_data: REVOKE pg_read_all_data FROM pm_app',
    ],
  ])('for %s', async (_label, setup, teardown, object, detail) => {
    const { details } = await mutated(setup, teardown);

    expect(details.find((violation) => violation.object === object)?.detail).toBe(detail);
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
      'grant truncate on public.participants to pm_app',
      'revoke truncate on public.participants from pm_app',
    );

    expect(details[0]?.detail).toBe(
      'pm_app holds TRUNCATE: REVOKE TRUNCATE ON public.participants FROM pm_app',
    );
  });
});
