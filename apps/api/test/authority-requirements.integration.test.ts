import { createRuleRegistry, DEMO_AUTHORITY_PACK } from '@pm/rules';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthorityRequirementGenerator } from '../src/modules/authority-approvals/authority-requirement.generator.js';
import { AuthorityRequirementRepository } from '../src/modules/authority-approvals/authority-requirement.repository.js';
import { NoEvidenceRecordedYet } from '../src/modules/authority-approvals/requirement-evidence.js';
import { RefreshAuthorityRequirementsJob } from '../src/modules/authority-approvals/refresh-requirements.job.js';
import type { Database } from '../src/platform/database/database.js';
import { NumberingService } from '../src/platform/numbering/numbering.service.js';
import { createStub } from './support/create-stub.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';
import type { PinoLogger } from 'nestjs-pino';

// authority_requirements (class WSH) against a real Postgres as the runtime role pm_app: tenant and
// project isolation, the grants, the constraints, and the generator end to end (numbers, pins,
// idempotent re-run). The class and policy shape are also checked by table-class-fitness.

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT_A1 = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const PROJECT_A2 = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const PROJECT_B1 = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
const ORG_A = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const ORG_B = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
const HASH = `sha256:${'a'.repeat(64)}`;

let postgres: MigratedPostgres;
let database: Database;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  const { adminPool } = postgres;
  await adminPool.query(`insert into tenants (id, name) values ($1, 'A'), ($2, 'B')`, [
    TENANT_A,
    TENANT_B,
  ]);
  await adminPool.query(
    `insert into projects (id, tenant_id, name, code) values ($1, $4, 'A1', 'AAA1'), ($2, $4, 'A2', 'AAA2'), ($3, $5, 'B1', 'BBB1')`,
    [PROJECT_A1, PROJECT_A2, PROJECT_B1, TENANT_A, TENANT_B],
  );
  await adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $3, 'Org A', '{consultant}'), ($2, $4, 'Org B', '{consultant}')`,
    [ORG_A, ORG_B, TENANT_A, TENANT_B],
  );
  // One connection, so every transaction reuses it: a scope that leaked would show.
  database = postgres.createAppDatabase(1);
});

afterAll(async () => {
  await postgres.stop();
});

/** A valid rule-pack row. `suffix` makes the key, ref and seq unique. */
async function seedRow(
  tenantId: string,
  projectId: string,
  suffix: number,
  extra: Record<string, unknown> = {},
): Promise<void> {
  const columns = {
    tenant_id: tenantId,
    project_id: projectId,
    ref: `ARQ-X-${String(suffix)}`,
    // High, so the generator's own numbers (from 1) never collide with a fixture.
    seq: 9000 + suffix,
    requirement_key: `item_${String(suffix)}`,
    origin: 'rule_pack',
    title_en: 'DEMO: item',
    authority_key: 'demo.municipality',
    kind: 'approval',
    evidence_kind: 'document',
    stage: 'DS',
    rule_status: 'required',
    reference_required: true,
    needs_acceptance: false,
    applicability: 'applies',
    obtained_by_party_type: 'lead_consultant',
    pack_id: 'demo-authority-requirements',
    pack_version: '1.0.0',
    pack_content_hash: HASH,
    ...extra,
  };
  const names = Object.keys(columns);
  await postgres.adminPool.query(
    `insert into authority_requirements (${names.join(', ')}) values (${names.map((_n, index) => `$${String(index + 1)}`).join(', ')})`,
    Object.values(columns),
  );
}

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
    await seedRow(TENANT_A, PROJECT_A1, 1);
    await seedRow(TENANT_A, PROJECT_A2, 2);
    await seedRow(TENANT_B, PROJECT_B1, 3);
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
          applicability, obtained_by_party_type, pack_id, pack_version, pack_content_hash)
        values (${TENANT_A}, ${PROJECT_A2}, 'ARQ-X-99', 99, 'sneaky', 'rule_pack', 't', 'demo.x', 'approval',
          'document', 'DS', 'required', true, false, 'applies', 'lead_consultant', 'p', '1.0.0', ${HASH})`),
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
    const attempt = seedRow(TENANT_A, PROJECT_A1, 500, extra);
    await expect(attempt).rejects.toThrow(message);
  });

  it('rejects_a_duplicate_requirement_key_in_one_project_but_allows_it_in_another', async () => {
    await expect(seedRow(TENANT_A, PROJECT_A1, 600, { requirement_key: 'item_1' })).rejects.toThrow(
      /authority_requirements_key_uq/,
    );
    await seedRow(TENANT_A, PROJECT_A2, 601, { requirement_key: 'item_1' });
  });

  it('rejects_an_obtaining_organisation_of_another_tenant', async () => {
    await expect(seedRow(TENANT_A, PROJECT_A1, 700, { obtained_by_org_id: ORG_B })).rejects.toThrow(
      /authority_requirements_obtained_by_org_fk/,
    );
    await seedRow(TENANT_A, PROJECT_A1, 701, { obtained_by_org_id: ORG_A });
  });
});

describe('the generator against Postgres', () => {
  const logger = createStub<Pick<PinoLogger, 'debug' | 'info'>>({
    debug: () => undefined,
    info: () => undefined,
  });
  const generator = new AuthorityRequirementGenerator(
    createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' }),
    new AuthorityRequirementRepository(),
    new NumberingService(logger),
    new NoEvidenceRecordedYet(),
    () => new Date('2026-12-07T08:00:00Z'),
    logger,
  );
  const job = () => new RefreshAuthorityRequirementsJob(database, generator);
  const input = (tenantId: string, projectId: string) => ({
    tenantId,
    projectId,
    jurisdiction: { level: 'emirate', emirate: 'dubai' } as const,
    attributes: { buildingClass: 'non_villa', storeysAboveGround: 11, basementLevels: 2 } as const,
    organisationsByPartyType: { lead_consultant: [tenantId === TENANT_A ? ORG_A : ORG_B] },
  });
  const total = DEMO_AUTHORITY_PACK.rules.length;

  const rowsOf = (tenantId: string, projectId: string) =>
    database.withScope({ tenantId, projectId }, async (tx) => {
      const result = await tx.execute<{
        requirement_key: string;
        ref: string;
        seq: number;
        pack_content_hash: string;
        obtained_by_org_id: string | null;
        applicability: string;
        row_version: number;
      }>(
        sql`select requirement_key, ref, seq, pack_content_hash, obtained_by_org_id, applicability, row_version from authority_requirements where requirement_key like 'demo\_%' order by seq`,
      );
      return result.rows;
    });

  it('writes_numbered_pinned_rows_for_the_project_and_for_no_other', async () => {
    const result = await job().run(input(TENANT_A, PROJECT_A2));
    expect(result).toMatchObject({ inserted: total, rulesInForce: total });
    const rows = await rowsOf(TENANT_A, PROJECT_A2);
    expect(rows).toHaveLength(total);
    expect(rows[0]).toMatchObject({
      ref: 'ARQ-AAA2-0001',
      seq: 1,
      pack_content_hash: DEMO_AUTHORITY_PACK.content_hash,
    });
    expect(
      rows.find((row) => row.requirement_key === 'demo_preliminary_design_approval')
        ?.obtained_by_org_id,
    ).toBe(ORG_A);
    expect(await rowsOf(TENANT_B, PROJECT_B1)).toEqual([]);
  });

  it('is_idempotent_a_second_run_inserts_nothing_and_changes_no_row', async () => {
    const before = await rowsOf(TENANT_A, PROJECT_A2);
    const second = await job().run(input(TENANT_A, PROJECT_A2));
    expect(second).toMatchObject({ inserted: 0, withdrawn: 0, flagged: 0, reinstated: 0 });
    expect(await rowsOf(TENANT_A, PROJECT_A2)).toEqual(before);
  });

  it('serialises_two_runs_at_once_so_the_unique_key_never_fires', async () => {
    const [first, second] = await Promise.all([
      job().run(input(TENANT_B, PROJECT_B1)),
      job().run(input(TENANT_B, PROJECT_B1)),
    ]);
    expect(first.inserted + second.inserted).toBe(total);
    expect(await rowsOf(TENANT_B, PROJECT_B1)).toHaveLength(total);
  });

  it('rolls_the_numbers_back_with_the_rows_when_a_run_fails', async () => {
    const countRows = async (): Promise<number> => {
      const result = await postgres.adminPool.query<{ n: number }>(
        `select count(*)::int as n from authority_requirements where project_id = $1`,
        [PROJECT_A1],
      );
      return result.rows[0]?.n ?? -1;
    };
    const rowsBefore = await countRows();
    await postgres.adminPool.query(`update projects set code = null where id = $1`, [PROJECT_A1]);
    await expect(job().run(input(TENANT_A, PROJECT_A1))).rejects.toThrow(/no code/);
    await postgres.adminPool.query(`update projects set code = 'AAA1' where id = $1`, [PROJECT_A1]);
    expect(await countRows()).toBe(rowsBefore);
  });
});
