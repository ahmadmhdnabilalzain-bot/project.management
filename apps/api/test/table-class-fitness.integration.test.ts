import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TableClass } from '../src/platform/database/table-classes.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';
import {
  findRlsViolations,
  REVIEWED_RLS_OPTIONS,
  type RlsPolicyAllowlist,
} from './support/rls-fitness.js';
import { UNCLASSIFIED_PENDING } from './support/reviewed-table-classes.js';
import { findTableClassViolations, containsOr } from './support/table-class-fitness.js';

// The table-class rules (ADR-0005 Amendments 2 and 4, rulings R9 and section 2) against the live
// migrated schema, and against deliberately bad tables to prove each rule fires. The last block
// mutates the real record_number_counter policy and restores it, to show the live check notices.

let postgres: MigratedPostgres;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

const SCRATCH = 'class_probe';
const TENANT = `nullif(current_setting('app.tenant_id', true), '')::uuid`;
const PROJECT = `nullif(current_setting('app.project_id', true), '')::uuid`;
const SCOPE = `tenant_id = ${TENANT} and project_id = ${PROJECT}`;

/** A correct WSH table: both columns, RLS on and forced, the one scope policy TO pm_app. */
const goodTable = (name: string, extraColumns = '') =>
  `create table ${SCRATCH}.${name} (tenant_id uuid not null, project_id uuid not null${extraColumns});
   alter table ${SCRATCH}.${name} enable row level security;
   alter table ${SCRATCH}.${name} force row level security;
   create policy tenant_project_scope on ${SCRATCH}.${name} as permissive for all to pm_app
     using (${SCOPE}) with check (${SCOPE});`;

async function probe(
  setup: string,
  tableClasses: Readonly<Record<string, TableClass>> = {},
  policyAllowlist: RlsPolicyAllowlist = {},
  unclassified?: { check: boolean; pending?: Record<string, string> },
) {
  await postgres.adminPool.query(
    `drop schema if exists ${SCRATCH} cascade; create schema ${SCRATCH};`,
  );
  try {
    await postgres.adminPool.query(setup);
    return await findTableClassViolations(postgres.adminPool, {
      tableClasses,
      schemas: [SCRATCH],
      policyAllowlist,
      checkUnclassified: unclassified?.check ?? false,
      unclassifiedPending: unclassified?.pending ?? {},
    });
  } finally {
    await postgres.adminPool.query(`drop schema ${SCRATCH} cascade`);
  }
}

/** The class gate a CON table needs next to its scope policy. */
const CON_MEMBERSHIP = `exists (select 1 from contract_party c where c.contract_id = notes.contract_id
   and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)`;
const conGate = `create policy con_contract_party on ${SCRATCH}.notes as restrictive for all to pm_app
   using (${CON_MEMBERSHIP}) with check (${CON_MEMBERSHIP});`;

const rules = (violations: { rule: string }[]) => violations.map((violation) => violation.rule);

describe('table-class fitness: the real schema', () => {
  it('has no violation, and the registry reaches the live record_number_counter', async () => {
    const violations = await findTableClassViolations(postgres.adminPool);

    expect(violations).toEqual([]);
    expect(
      await findRlsViolations(postgres.adminPool, REVIEWED_RLS_OPTIONS),
      'the RLS fitness check must accept the project-scoped policy through the registry',
    ).toEqual([]);
  });
});

describe('table-class fitness: containsOr', () => {
  it.each([
    ['a = 1 OR b = 2', true],
    ['(a = 1) or (b = 2)', true],
    ["a = 'x or y'", false],
    ["a = 'it''s or not'", false],
    ['color = 1', false],
    ['order_id = 1', false],
  ])('%s -> %s', (expression, expected) => {
    expect(containsOr(expression)).toBe(expected);
  });
});

describe('table-class fitness: the rules fire on a bad table', () => {
  const T = `${SCRATCH}.notes`;

  it('accepts a correct WSH table (so the probes below fail for their stated reason)', async () => {
    await expect(probe(goodTable('notes'), { [T]: 'WSH' })).resolves.toEqual([]);
  });

  it('flags OR in any policy, on any table, registered or not', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.anything (id int, owner_ok boolean);
       alter table ${SCRATCH}.anything enable row level security;
       create policy sneaky on ${SCRATCH}.anything using (owner_ok or id = 1);`,
    );

    expect(rules(violations)).toEqual(['policy-uses-or']);
  });

  it('flags a RESTRICTIVE policy that is not explicitly TO pm_app', async () => {
    const forPublic = await probe(
      `${goodTable('notes')}
       create policy class_gate on ${T} as restrictive for all using (true);`,
      { [T]: 'WSH' },
    );
    const forOther = await probe(
      `${goodTable('notes')}
       create policy class_gate on ${T} as restrictive for all to pm_relay using (true);`,
      { [T]: 'WSH' },
    );
    const correct = await probe(
      `${goodTable('notes')}
       create policy class_gate on ${T} as restrictive for all to pm_app using (true);`,
      { [T]: 'WSH' },
    );

    expect(rules(forPublic)).toEqual(['restrictive-policy-role']);
    expect(rules(forOther)).toEqual(['restrictive-policy-role']);
    expect(correct).toEqual([]);
  });

  it('flags a registered table that does not exist', async () => {
    const violations = await probe('select 1', { [`${SCRATCH}.ghost`]: 'WSH' });

    expect(rules(violations)).toEqual(['class-registry-table-missing']);
  });

  it.each([
    ['WSH', 'project_id', 'create table X (tenant_id uuid not null)'],
    ['WSH', 'tenant_id', 'create table X (project_id uuid not null)'],
    ['PRV', 'owner_org_id', 'create table X (tenant_id uuid not null, project_id uuid not null)'],
    ['CON', 'contract_id', 'create table X (tenant_id uuid not null, project_id uuid not null)'],
  ] as const)('flags a %s table without %s', async (tableClass, column, create) => {
    const violations = await probe(create.replace('X', T), { [T]: tableClass });

    expect(violations).toContainEqual(
      expect.objectContaining({
        rule: 'class-column-missing',
        detail: expect.stringContaining(column) as unknown,
      }),
    );
  });

  it('requires contract_id NOT NULL on a CON table', async () => {
    const nullable = await probe(`${goodTable('notes', ', contract_id uuid')}${conGate}`, {
      [T]: 'CON',
    });
    const notNull = await probe(`${goodTable('notes', ', contract_id uuid not null')}${conGate}`, {
      [T]: 'CON',
    });

    expect(rules(nullable)).toEqual(['class-column-missing']);
    expect(notNull).toEqual([]);
  });

  it('flags a project-scoped table with no scope policy', async () => {
    const violations = await probe(
      `create table ${T} (tenant_id uuid not null, project_id uuid not null);
       alter table ${T} enable row level security;
       alter table ${T} force row level security;`,
      { [T]: 'WSH' },
    );

    expect(rules(violations)).toEqual(['class-scope-policy-missing']);
  });

  // GRT is covered in test/grants/grants.fitness.integration.test.ts: it also needs the
  // declaration (trigger and definer policy) and a non-trivial restrictive predicate.
  it.each([
    ['PRV', 'prv_owner_org'],
    ['CON', 'con_contract_party'],
  ] as const)(
    'requires %s to carry the RESTRICTIVE %s policy, and only under that name and kind',
    async (tableClass, policyName) => {
      const columns = { PRV: ', owner_org_id uuid', CON: ', contract_id uuid not null' }[
        tableClass
      ];
      const base = goodTable('notes', columns);
      const body = tableClass === 'CON' ? CON_MEMBERSHIP : 'true';
      const gate = (name: string, kind: string) =>
        `create policy ${name} on ${T} as ${kind} for all to pm_app using (${body}) with check (${body});`;

      const none = await probe(base, { [T]: tableClass });
      const wrongName = await probe(`${base}${gate('some_gate', 'restrictive')}`, {
        [T]: tableClass,
      });
      const permissiveKind = await probe(`${base}${gate(policyName, 'permissive')}`, {
        [T]: tableClass,
      });
      const correct = await probe(`${base}${gate(policyName, 'restrictive')}`, {
        [T]: tableClass,
      });

      expect(rules(none)).toEqual(['class-restrictive-policy-missing']);
      expect(rules(wrongName)).toEqual(['class-restrictive-policy-missing']);
      expect(rules(permissiveKind)).toContain('class-restrictive-policy-missing');
      expect(correct).toEqual([]);
    },
  );

  it.each([
    ['to public', `to public`, SCOPE, 'permissive'],
    ['tenant only', `to pm_app`, `tenant_id = ${TENANT}`, 'permissive'],
    ['project only', `to pm_app`, `project_id = ${PROJECT}`, 'permissive'],
    ['restrictive', `to pm_app`, SCOPE, 'restrictive'],
    ['with an extra term', `to pm_app`, `${SCOPE} and true`, 'permissive'],
  ])('flags a scope policy that is %s', async (_label, to, predicate, kind) => {
    const violations = await probe(
      `create table ${T} (tenant_id uuid not null, project_id uuid not null);
       alter table ${T} enable row level security;
       alter table ${T} force row level security;
       create policy tenant_project_scope on ${T} as ${kind} for all ${to}
         using (${predicate}) with check (${predicate});`,
      { [T]: 'WSH' },
    );

    expect(rules(violations)).toContain('class-scope-policy-invalid');
  });

  it('flags a second PERMISSIVE policy (it would OR with the scope policy) unless reviewed', async () => {
    const setup = `${goodTable('notes')}
       create policy job_role on ${T} as permissive for select to pm_relay using (true);`;

    const violations = await probe(setup, { [T]: 'WSH' });
    const reviewed = await probe(
      setup,
      { [T]: 'WSH' },
      { [`${T}.job_role`]: { roles: ['pm_relay'], command: 'SELECT', reason: 'probe' } },
    );
    const wrongRole = await probe(
      setup,
      { [T]: 'WSH' },
      { [`${T}.job_role`]: { roles: ['pm_app'], command: 'SELECT', reason: 'probe' } },
    );

    expect(rules(violations)).toEqual(['class-extra-permissive-policy']);
    expect(reviewed).toEqual([]);
    expect(rules(wrongRole)).toEqual(['class-extra-permissive-policy']);
  });

  it('does not hold a TEN table to the project scope policy', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.cfg (tenant_id uuid not null);
       alter table ${SCRATCH}.cfg enable row level security;`,
      { [`${SCRATCH}.cfg`]: 'TEN' },
    );

    expect(violations).toEqual([]);
  });

  it('holds a TND table to the project scope and to the membership policy', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.bids (tenant_id uuid not null);
       alter table ${SCRATCH}.bids enable row level security;`,
      { [`${SCRATCH}.bids`]: 'TND' },
    );

    expect(rules(violations)).toEqual([
      'class-column-missing',
      'class-scope-policy-missing',
      'class-restrictive-policy-missing',
    ]);
  });
});

describe('table-class fitness: the membership policy of a TND table', () => {
  const T = `${SCRATCH}.notes`;
  // A stand-in: the rule reads the policy text, which has to name the membership function.
  const member = `create function ${SCRATCH}.is_tender_member(p uuid) returns boolean
    language sql as 'select false';`;
  const asks = `${SCRATCH}.is_tender_member(tenant_id)`;
  const found = async (policy: string) =>
    rules(
      await probe(
        `${member} ${goodTable('notes')}
         create policy tender_membership on ${T} as restrictive ${policy};`,
        { [T]: 'TND' },
      ),
    );

  it.each([
    ['for select', `for select to pm_app using (${asks})`],
    ['for all', `for all to pm_app using (${asks}) with check (${asks})`],
    ['for all, checking as it reads', `for all to pm_app using (${asks})`],
  ])('accepts one that asks %s', async (_label, policy) => {
    expect(await found(policy)).toEqual([]);
  });

  it.each([
    ['lets everybody through', `for all to pm_app using (true)`],
    ['covers inserts only', `for insert to pm_app with check (${asks})`],
    ['covers updates only', `for update to pm_app using (${asks})`],
    ['writes without asking', `for all to pm_app using (${asks}) with check (true)`],
  ])('refuses one that %s', async (_label, policy) => {
    expect(await found(policy)).toEqual(['class-restrictive-policy-trivial']);
  });
});

describe('table-class fitness: every table is classified', () => {
  const T = `${SCRATCH}.notes`;
  const plain = `create table ${T} (id int); alter table ${T} enable row level security;`;

  it('flags an application table that is not registered, global or pending', async () => {
    const violations = await probe(plain, {}, {}, { check: true });

    expect(violations).toEqual([expect.objectContaining({ table: T, rule: 'table-unclassified' })]);
  });

  it('accepts a table that is registered, pending with a reason, or in the global allowlist', async () => {
    const registered = await probe(plain, { [T]: 'TEN' }, {}, { check: true });
    const pending = await probe(
      plain,
      {},
      {},
      { check: true, pending: { [T]: 'TEN; later slice' } },
    );

    expect(registered).toEqual([]);
    expect(pending).toEqual([]);
  });

  it('flags a pending entry that is now classified, and rejects one without a reason', async () => {
    const stale = await probe(plain, { [T]: 'TEN' }, {}, { check: true, pending: { [T]: 'x' } });

    expect(stale).toEqual([expect.objectContaining({ table: T, rule: 'pending-entry-stale' })]);
    await expect(probe(plain, {}, {}, { check: true, pending: { [T]: ' ' } })).rejects.toThrow(
      /needs a reason/,
    );
  });

  it('flags a pending entry whose table no longer exists in the live database', async () => {
    const violations = await findTableClassViolations(postgres.adminPool, {
      unclassifiedPending: { ...UNCLASSIFIED_PENDING, 'public.ghost_table': 'TEN; gone' },
    });

    expect(violations).toEqual([
      expect.objectContaining({ table: 'public.ghost_table', rule: 'pending-entry-stale' }),
    ]);
  });
});

describe('table-class fitness: mutating the real record_number_counter policy', () => {
  const TABLE = 'public.record_number_counter';
  const policy = (using: string, to = 'pm_app', kind = 'permissive') =>
    `drop policy tenant_project_scope on ${TABLE};
     create policy tenant_project_scope on ${TABLE} as ${kind} for all to ${to}
       using (${using}) with check (${using});`;
  const restore = () => policy(SCOPE);

  async function withMutation(mutation: string) {
    try {
      await postgres.adminPool.query(mutation);
      return await findTableClassViolations(postgres.adminPool);
    } finally {
      await postgres.adminPool.query(restore());
    }
  }

  it.each([
    ['drops the project predicate', policy(`tenant_id = ${TENANT}`)],
    ['drops the tenant predicate', policy(`project_id = ${PROJECT}`)],
    ['opens the policy up with an OR', policy(`${SCOPE} or true`)],
    ['rebinds the policy to PUBLIC', policy(SCOPE, 'public')],
  ])('notices when someone %s', async (_label, mutation) => {
    const violations = await withMutation(mutation);

    expect(violations.length).toBeGreaterThan(0);
    expect(violations.every((violation) => violation.table === TABLE)).toBe(true);
  });

  it('is clean again after the restore', async () => {
    await expect(findTableClassViolations(postgres.adminPool)).resolves.toEqual([]);
  });
  describe('class CON and money placement', () => {
    const CON = ', contract_id uuid not null';
    const T = `${SCRATCH}.notes`;
    const conTable = goodTable('notes', CON);

    it.each([
      ['USING (true)', 'using (true) with check (true)'],
      ['no WITH CHECK on the membership', `using (${CON_MEMBERSHIP}) with check (true)`],
      [
        'the participant compared with another setting',
        `using (${CON_MEMBERSHIP.replace('app.participant_id', 'app.tenant_id')})`,
      ],
    ])('flags a membership policy with %s', async (_label, clauses) => {
      const violations = await probe(
        `${conTable}create policy con_contract_party on ${T} as restrictive for all to pm_app ${clauses};`,
        { [T]: 'CON' },
      );

      expect(rules(violations)).toEqual(['class-con-policy-body']);
    });

    it('flags a CON row the runtime role can move to another contract', async () => {
      const violations = await probe(`${conTable}${conGate}grant update on ${T} to pm_app;`, {
        [T]: 'CON',
      });

      expect(new Set(rules(violations))).toEqual(new Set(['con-column-updatable']));
    });

    it.each(['cost_minor bigint', 'currency text'])(
      'flags %s on a table that is not CON',
      async (column) => {
        const violations = await probe(goodTable('notes', `, ${column}`), { [T]: 'WSH' });

        expect(rules(violations)).toEqual(['money-column-outside-con']);
      },
    );

    // Money of a tender has no contract: it may sit outside CON only behind its price-side policy.
    it('flags tender money whose price-side policy is gone', async () => {
      const table = 'public.bid_boq_lines';
      await postgres.adminPool.query(`alter policy tender_price_side on ${table} rename to gone`);
      try {
        const violations = await findTableClassViolations(postgres.adminPool);

        expect(new Set(violations.map((violation) => violation.rule))).toEqual(
          new Set(['money-column-outside-con']),
        );
        expect(violations.every((violation) => violation.table === table)).toBe(true);
      } finally {
        await postgres.adminPool.query(`alter policy gone on ${table} rename to tender_price_side`);
      }
    });

    it('flags a write grant on the contract membership', async () => {
      await postgres.adminPool.query('grant insert on public.contract_party to pm_app');
      try {
        const violations = await findTableClassViolations(postgres.adminPool);

        expect(violations.map((violation) => violation.rule)).toEqual(['membership-write-grant']);
      } finally {
        await postgres.adminPool.query('revoke insert on public.contract_party from pm_app');
      }
    });
  });
});

describe('table-class fitness: the membership policies of an MBR table', () => {
  const T = `${SCRATCH}.notes`;
  const USER = "nullif(current_setting('app.user_id', true), '')::uuid";
  const asks = `tenant_id = ${USER}`;
  const policy = (name: string, clause: string) =>
    `create policy ${name} on ${T} as restrictive ${clause};`;
  const COMPLETE = {
    select: `for select to pm_app using (${asks})`,
    insert: `for insert to pm_app with check (${asks})`,
    update: `for update to pm_app using (${asks}) with check (${asks})`,
    delete: `for delete to pm_app using (${asks})`,
  };
  const found = async (clauses: Readonly<Record<string, string>>) =>
    rules(
      await probe(
        `${goodTable('notes')} ${Object.entries(clauses)
          .map(([command, clause]) =>
            policy(command === 'select' ? 'mbr_membership' : `mbr_membership_${command}`, clause),
          )
          .join(' ')}`,
        { [T]: 'MBR' },
      ),
    );

  it('accepts one policy per command that each ask about the person', async () => {
    expect(await found(COMPLETE)).toEqual([]);
  });

  it.each(['insert', 'update', 'delete'] as const)('flags a missing %s policy', async (command) => {
    const { [command]: _left, ...rest } = COMPLETE;

    expect(await found(rest)).toEqual(['class-restrictive-policy-trivial']);
  });

  it.each([
    ['select', 'for select to pm_app using (true)'],
    ['insert', 'for insert to pm_app with check (true)'],
    ['update', `for update to pm_app using (${asks}) with check (true)`],
    ['delete', 'for delete to pm_app using (tenant_id is not null)'],
  ])('flags a %s policy that does not ask about the person', async (command, clause) => {
    expect(await found({ ...COMPLETE, [command]: clause })).toEqual([
      'class-restrictive-policy-trivial',
    ]);
  });

  it('flags an MBR table with no membership policy at all', async () => {
    const violations = await probe(goodTable('notes'), { [T]: 'MBR' });

    expect(rules(violations)).toContain('class-restrictive-policy-missing');
    expect(rules(violations)).toContain('class-restrictive-policy-trivial');
  });
});
