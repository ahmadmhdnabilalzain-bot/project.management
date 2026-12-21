import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  HASH,
  ORG_A,
  ORG_B,
  PROJECT_A1,
  PROJECT_A2,
  PROJECT_B1,
  seedRow,
  seedTenantsAndProjects,
  TENANT_A,
  TENANT_B,
} from './support/authority-requirements.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// authority_requirements (class WSH) against a real Postgres as the runtime role pm_app: tenant and
// project isolation, the grants and the constraints. The class and policy shape are also checked by
// table-class-fitness; the generator end to end is in authority-generator.integration.test.ts.

let postgres: MigratedPostgres;
let database: Database;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await seedTenantsAndProjects(postgres);
  // One connection, so every transaction reuses it: a scope that leaked would show.
  database = postgres.createAppDatabase(1);
});

afterAll(async () => {
  await postgres.stop();
});

const keysIn = (scope: { tenantId: string; projectId?: string }) =>
  database.withScope(scope, async (tx) => {
    const result = await tx.execute<{ requirement_key: string }>(
      sql`select requirement_key from authority_requirements order by requirement_key`,
    );
    return result.rows.map((row) => row.requirement_key);
  });

const failure = async (attempt: Promise<unknown>): Promise<string> => {
  try {
    await attempt;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return cause instanceof Error ? cause.message : String(error);
  }
  throw new Error('expected the statement to fail');
};

describe('authority_requirements isolation (class WSH)', () => {
  beforeAll(async () => {
    await seedRow(postgres, TENANT_A, PROJECT_A1, 1);
    await seedRow(postgres, TENANT_A, PROJECT_A2, 2);
    await seedRow(postgres, TENANT_B, PROJECT_B1, 3);
  });

  it('shows_exactly_the_rows_of_the_bound_tenant_and_project', async () => {
    expect(await keysIn({ tenantId: TENANT_A, projectId: PROJECT_A1 })).toEqual(['item_1']);
    expect(await keysIn({ tenantId: TENANT_A, projectId: PROJECT_A2 })).toEqual(['item_2']);
    expect(await keysIn({ tenantId: TENANT_B, projectId: PROJECT_B1 })).toEqual(['item_3']);
  });

  it('shows_nothing_across_tenants_whatever_project_the_scope_names', async () => {
    expect(await keysIn({ tenantId: TENANT_A, projectId: PROJECT_B1 })).toEqual([]);
    expect(await keysIn({ tenantId: TENANT_B, projectId: PROJECT_A1 })).toEqual([]);
  });

  it('fails_closed_when_no_project_is_bound', async () => {
    expect(await keysIn({ tenantId: TENANT_A })).toEqual([]);
  });

  it('refuses_an_insert_outside_the_bound_project', async () => {
    const attempt = database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, (tx) =>
      tx.execute(sql`
        insert into authority_requirements (tenant_id, project_id, ref, seq, requirement_key, origin, title_en,
          authority_key, kind, evidence_kind, stage, rule_status, reference_required, needs_acceptance,
          applies_when, applicability, obtained_by_party_type, pack_id, pack_version, pack_content_hash)
        values (${TENANT_A}, ${PROJECT_A2}, 'ARQ-X-99', 99, 'sneaky', 'rule_pack', 't', 'demo.x', 'approval',
          'document', 'DS', 'required', true, false, '[]', 'applies', 'lead_consultant', 'p', '1.0.0', ${HASH})`),
    );
    expect(await failure(attempt)).toMatch(/row-level security/);
  });

  it('keeps_force_row_level_security_on', async () => {
    const result = await postgres.adminPool.query<{
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `select relrowsecurity, relforcerowsecurity from pg_class where relname = 'authority_requirements'`,
    );
    expect(result.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });
});

describe('authority_requirements grants and constraints', () => {
  const scope = { tenantId: TENANT_A, projectId: PROJECT_A1 };

  it.each(['pm_timer', 'pm_workflow_definer'])('gives_%s_no_access', async (role) => {
    const result = await postgres.adminPool.query<{ allowed: boolean }>(
      `select has_table_privilege($1, 'authority_requirements', 'SELECT, INSERT, UPDATE, DELETE')
           or has_any_column_privilege($1, 'authority_requirements', 'SELECT, INSERT, UPDATE') as allowed`,
      [role],
    );
    expect(result.rows[0]?.allowed).toBe(false);
  });

  it('gives_the_runtime_role_no_delete', async () => {
    const attempt = database.withScope(scope, (tx) =>
      tx.execute(sql`delete from authority_requirements`),
    );
    expect(await failure(attempt)).toMatch(/permission denied/);
  });

  it('lets_the_runtime_role_update_an_answer_but_not_the_pinned_copy_of_the_entry', async () => {
    const answered = await database.withScope(scope, (tx) =>
      tx.execute(
        sql`update authority_requirements set applicability = 'not_applicable' where requirement_key = 'item_1'`,
      ),
    );
    expect(answered.rowCount).toBe(1);
    const retitled = database.withScope(scope, (tx) =>
      tx.execute(
        sql`update authority_requirements set title_en = 'Renamed' where requirement_key = 'item_1'`,
      ),
    );
    expect(await failure(retitled)).toMatch(/permission denied/);
    const repinned = database.withScope(scope, (tx) =>
      tx.execute(
        sql`update authority_requirements set pack_version = '9.9.9' where requirement_key = 'item_1'`,
      ),
    );
    expect(await failure(repinned)).toMatch(/permission denied/);
    const repredicated = database.withScope(scope, (tx) =>
      tx.execute(
        sql`update authority_requirements set applies_when = '[]' where requirement_key = 'item_1'`,
      ),
    );
    expect(await failure(repredicated)).toMatch(/permission denied/);
  });

  it('grows_row_version_by_exactly_one_on_an_update', async () => {
    const versionOf = (tx: Parameters<Parameters<Database['withScope']>[1]>[0]) =>
      tx
        .execute<{ row_version: number }>(
          sql`select row_version from authority_requirements where requirement_key = 'item_1'`,
        )
        .then((result) => result.rows[0]?.row_version ?? 0);
    const [before, after] = await database.withScope(scope, async (tx) => {
      const first = await versionOf(tx);
      await tx.execute(
        sql`update authority_requirements set applicability_reason = 'checked' where requirement_key = 'item_1'`,
      );
      return [first, await versionOf(tx)] as const;
    });
    expect(after).toBe(before + 1);
  });

  it('refuses_a_client_written_row_version', async () => {
    const attempt = database.withScope(scope, (tx) =>
      tx.execute(
        sql`update authority_requirements set row_version = 50 where requirement_key = 'item_1'`,
      ),
    );
    expect(await failure(attempt)).toMatch(/permission denied/);
  });

  it.each([
    ['an_unknown_stage', { stage: 'XX' }, /authority_requirements_stage_valid/],
    ['an_unknown_gate', { gate_key: 'opening' }, /authority_requirements_gate_valid/],
    [
      'an_authority_as_obtainer',
      { obtained_by_party_type: 'authority' },
      /authority_requirements_obtained_by_party_type_valid/,
    ],
    [
      'a_rule_pack_row_without_a_pin',
      { pack_id: null },
      /authority_requirements_pin_matches_origin/,
    ],
    ['a_tenant_row_with_a_pin', { origin: 'tenant' }, /authority_requirements_pin_matches_origin/],
    [
      'a_malformed_pack_hash',
      { pack_content_hash: 'md5:abc' },
      /authority_requirements_pack_hash_format/,
    ],
    ['a_zero_validity', { validity_months: 0 }, /authority_requirements_validity_positive/],
    ['a_capitalised_key', { requirement_key: 'Bad' }, /authority_requirements_key_format/],
  ])('rejects_%s', async (_name, extra, message) => {
    const attempt = seedRow(postgres, TENANT_A, PROJECT_A1, 500, extra);
    await expect(attempt).rejects.toThrow(message);
  });

  it('rejects_a_duplicate_requirement_key_in_one_project_but_allows_it_in_another', async () => {
    await expect(
      seedRow(postgres, TENANT_A, PROJECT_A1, 600, { requirement_key: 'item_1' }),
    ).rejects.toThrow(/authority_requirements_key_uq/);
    await seedRow(postgres, TENANT_A, PROJECT_A2, 601, { requirement_key: 'item_1' });
  });

  it('rejects_an_obtaining_organisation_of_another_tenant', async () => {
    await expect(
      seedRow(postgres, TENANT_A, PROJECT_A1, 700, { obtained_by_org_id: ORG_B }),
    ).rejects.toThrow(/authority_requirements_obtained_by_org_fk/);
    await seedRow(postgres, TENANT_A, PROJECT_A1, 701, { obtained_by_org_id: ORG_A });
  });
});
