import { DEMO_AUTHORITY_PACK } from '@pm/rules';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthorityRequirementRepository } from '../src/modules/authority-approvals/authority-requirement.repository.js';
import type { Database } from '../src/platform/database/database.js';
import {
  ORG_A,
  PROJECT_A1,
  PROJECT_A2,
  PROJECT_B1,
  seedTenantsAndProjects,
  TENANT_A,
  TENANT_B,
} from './support/authority-requirements.js';
import { generatorHarness } from './support/authority-generator-postgres.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// The requirement generator against a real Postgres as pm_app: numbers, pins, reruns, concurrency,
// a person acting while it runs, and the audit event in the same transaction.

let postgres: MigratedPostgres;
let database: Database;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await seedTenantsAndProjects(postgres);
  // Separate connections, so two runs are really concurrent.
  database = postgres.createAppDatabase(4);
});

afterAll(async () => {
  await postgres.stop();
});

describe('the generator against Postgres', () => {
  const { generatorWith, job, input, columnsOf, patch, auditsOf, rowsOf } = generatorHarness(
    () => ({
      postgres,
      database,
    }),
  );
  const total = DEMO_AUTHORITY_PACK.rules.length;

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

  it('reinstates_a_returned_entry_without_erasing_a_waiver', async () => {
    await patch('demo_site_registration', `decision = 'withdrawn'`);
    await patch(
      'demo_utility_final_connection',
      `decision = 'waived', rule_withdrawn_on = '2026-11-01'`,
    );
    const result = await job().run(input(TENANT_A, PROJECT_A2));
    expect(result).toMatchObject({ reinstated: 2 });
    expect(await columnsOf('demo_site_registration')).toMatchObject({
      decision: 'open',
      rule_withdrawn_on: null,
    });
    expect(await columnsOf('demo_utility_final_connection')).toMatchObject({
      decision: 'waived',
      rule_withdrawn_on: null,
    });
  });

  it('follows_new_participants_and_audits_only_a_run_that_changed_something', async () => {
    const before = await auditsOf(PROJECT_A2);
    const moved = await job().run({
      ...input(TENANT_A, PROJECT_A2),
      organisationsByPartyType: {},
    });
    expect(moved.updated).toBeGreaterThan(0);
    expect((await columnsOf('demo_preliminary_design_approval'))?.obtained_by_org_id).toBeNull();
    expect(await auditsOf(PROJECT_A2)).toBe(before + 1);
    const again = await job().run({ ...input(TENANT_A, PROJECT_A2), organisationsByPartyType: {} });
    expect(again).toMatchObject({ inserted: 0, updated: 0 });
    expect(await auditsOf(PROJECT_A2)).toBe(before + 1);
  });

  it('keeps_the_stored_predicates_until_an_attribute_changes', async () => {
    const key = 'demo_site_registration';
    // As if an older pack had written the row with a predicate the current pack does not have.
    await patch(
      key,
      `applies_when = '[{"attr":"basementLevels","gte":1}]', applicability = 'applies'`,
    );
    await job().run(input(TENANT_A, PROJECT_A2));
    expect((await columnsOf(key))?.applicability).toBe('applies');
    await job().run({ ...input(TENANT_A, PROJECT_A2), attributes: { basementLevels: 0 } });
    expect((await columnsOf(key))?.applicability).toBe('not_applicable');
  });

  it('audits_each_changed_row_under_its_own_id', async () => {
    const eventsOf = async (): Promise<number> => {
      const result = await postgres.adminPool.query<{ n: number }>(
        `select count(*)::int as n from audit_event e
           join authority_requirements r on r.id = e.record_id
          where r.project_id = $1 and r.requirement_key = $2 and e.record_type = 'authority_requirement'
            and e.before_hash is not null and e.after_hash is not null`,
        [PROJECT_A2, 'demo_site_registration'],
      );
      return result.rows[0]?.n ?? -1;
    };
    await patch('demo_site_registration', `decision = 'withdrawn'`);
    const before = await eventsOf();
    await job().run(input(TENANT_A, PROJECT_A2));
    expect(await eventsOf()).toBe(before + 1);
  });

  it('keeps_no_row_and_no_number_when_the_audit_event_cannot_be_written', async () => {
    await postgres.adminPool.query(`delete from authority_requirements where project_id = $1`, [
      PROJECT_A1,
    ]);
    const broken = { record: () => Promise.reject(new Error('audit down')) };
    await expect(
      job(generatorWith(new AuthorityRequirementRepository(), broken)).run(
        input(TENANT_A, PROJECT_A1),
      ),
    ).rejects.toThrow('audit down');
    expect(await rowsOf(TENANT_A, PROJECT_A1)).toEqual([]);
  });

  it('leaves_no_audit_event_when_the_transaction_rolls_back', async () => {
    const before = await auditsOf(PROJECT_A1);
    await expect(
      database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, async (tx) => {
        await generatorWith().refresh(tx, input(TENANT_A, PROJECT_A1));
        throw new Error('the caller failed later');
      }),
    ).rejects.toThrow('the caller failed later');
    expect(await auditsOf(PROJECT_A1)).toBe(before);
    expect(await rowsOf(TENANT_A, PROJECT_A1)).toEqual([]);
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
