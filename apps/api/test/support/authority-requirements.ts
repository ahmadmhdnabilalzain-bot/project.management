import type { MigratedPostgres } from './migrated-postgres.js';

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT_A1 = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
export const PROJECT_A2 = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
export const PROJECT_B1 = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
export const ORG_A = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
export const ORG_B = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
export const HASH = `sha256:${'a'.repeat(64)}`;

/** Two tenants, their projects and one organisation each. */
export async function seedTenantsAndProjects(postgres: MigratedPostgres): Promise<void> {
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
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $3, 'Org A', '{lead_consultant}'), ($2, $4, 'Org B', '{lead_consultant}')`,
    [ORG_A, ORG_B, TENANT_A, TENANT_B],
  );
}

/** A valid rule-pack row. `suffix` makes the key, ref and seq unique. */
export async function seedRow(
  postgres: MigratedPostgres,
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
    applies_when: '[]',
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
