import { getTableConfig, PgDialect, pgTable, uuid } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { GRT_POLICY_NAMES, GRT_WRITE_POLICY_NAMES } from './grant-roles.js';
import { grtDeclarationSql, grtPolicies, grtRestrictiveUsing } from './grt-table.js';

const notes = pgTable('notes', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  projectId: uuid('project_id').notNull(),
});
const dialect = new PgDialect();
const render = (expression: SQL | undefined): string => {
  if (expression === undefined) {
    throw new Error('the policy has no expression');
  }
  return dialect.sqlToQuery(expression).sql;
};
const squash = (text: string): string => text.replace(/\s+/g, ' ');

describe('grtPolicies', () => {
  const policies = grtPolicies(notes, 'submittal');
  const named = (name: string) => policies.find((policy) => policy.name === name);

  it('returns exactly the scope, class, definer and write policies', () => {
    expect(policies.map((policy) => policy.name)).toEqual([
      GRT_POLICY_NAMES.scope,
      GRT_POLICY_NAMES.restrictive,
      GRT_POLICY_NAMES.definer,
      ...Object.values(GRT_WRITE_POLICY_NAMES),
    ]);
  });

  it.each(Object.entries(GRT_WRITE_POLICY_NAMES))(
    'restricts %s to pm_app by asking who may write',
    (command, name) => {
      const policy = named(name);
      expect(policy).toMatchObject({ as: 'restrictive', for: command, to: 'pm_app' });
      expect(render(command === 'delete' ? policy?.using : policy?.withCheck)).toContain(
        'grt_caller_may_write()',
      );
    },
  );

  it('makes the scope policy permissive TO pm_app, for all commands', () => {
    expect(named(GRT_POLICY_NAMES.scope)).toMatchObject({
      as: 'permissive',
      for: 'all',
      to: 'pm_app',
    });
  });

  it('makes the class policy restrictive TO pm_app, for all commands', () => {
    expect(named(GRT_POLICY_NAMES.restrictive)).toMatchObject({
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
    });
  });

  it('makes the definer policy a SELECT policy TO pm_grant_definer with no grant check', () => {
    const definer = named(GRT_POLICY_NAMES.definer);

    expect(definer).toMatchObject({ as: 'permissive', for: 'select', to: 'pm_grant_definer' });
    expect(render(definer?.using)).not.toContain('record_party_grant');
  });

  it('keeps OR out of every policy', () => {
    for (const policy of policies) {
      expect(squash(render(policy.using ?? policy.withCheck))).not.toMatch(/\bor\b/i);
    }
  });

  it('is accepted by a table definition, with row-level security on', () => {
    const table = pgTable(
      'notes_with_policies',
      { id: uuid('id'), tenantId: uuid('tenant_id'), projectId: uuid('project_id') },
      (t) => [...grtPolicies(t, 'submittal')],
    ).enableRLS();

    expect(getTableConfig(table).policies).toHaveLength(6);
    expect(getTableConfig(table).enableRLS).toBe(true);
  });
});

describe('grtRestrictiveUsing', () => {
  it('reads the grant of this record type for the calling organisation, in this tenant and project', () => {
    const text = squash(render(grtRestrictiveUsing(notes, 'submittal')));

    expect(text).toContain(
      `"notes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid`,
    );
    expect(text).toContain(
      `"notes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid`,
    );
    expect(text).toContain('from "record_party_grant"');
    expect(text).toContain(`"record_party_grant"."record_type" = 'submittal'`);
    expect(text).toContain(`"record_party_grant"."record_id" = "notes"."id"`);
    expect(text).toContain(
      `"record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid`,
    );
  });

  it.each([
    '',
    'Submittal',
    '1submittal',
    'sub-mittal',
    "x'; drop table users; --",
    'a'.repeat(64),
  ])('rejects the record type %j, which is never allowed into SQL text', (recordType) => {
    expect(() => grtRestrictiveUsing(notes, recordType)).toThrow(RangeError);
    expect(() => grtPolicies(notes, recordType)).toThrow(RangeError);
  });
});

describe('grtDeclarationSql', () => {
  it('forces row-level security, then declares the table, as two migration statements', () => {
    expect(grtDeclarationSql('submittals', 'submittal')).toBe(
      `ALTER TABLE "submittals" FORCE ROW LEVEL SECURITY;\n--> statement-breakpoint\nSELECT public.grt_declare_table('submittals'::regclass, 'submittal');`,
    );
  });

  it('rejects a malformed table name or record type', () => {
    expect(() => grtDeclarationSql('Submittals; drop', 'submittal')).toThrow(RangeError);
    expect(() => grtDeclarationSql('submittals', "bad'type")).toThrow(RangeError);
  });
});
