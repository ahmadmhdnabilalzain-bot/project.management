import { createRuleRegistry, DEMO_AUTHORITY_PACK } from '@pm/rules';
import { sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthorityRequirementGenerator } from '../src/modules/authority-approvals/authority-requirement.generator.js';
import { AuthorityRequirementRepository } from '../src/modules/authority-approvals/authority-requirement.repository.js';
import { RefreshAuthorityRequirementsJob } from '../src/modules/authority-approvals/refresh-requirements.job.js';
import { NoEvidenceRecordedYet } from '../src/modules/authority-approvals/requirement-evidence.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import type { Database } from '../src/platform/database/database.js';
import { NumberingService } from '../src/platform/numbering/numbering.service.js';
import {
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
import { createStub } from './support/create-stub.js';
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
  const logger = createStub<Pick<PinoLogger, 'debug' | 'info' | 'warn'>>({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
  });
  const generatorWith = (
    repository = new AuthorityRequirementRepository(),
    audit: Pick<AuditWriter, 'record'> = new AuditWriter(),
  ) =>
    new AuthorityRequirementGenerator(
      createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' }),
      repository,
      new NumberingService(logger),
      new NoEvidenceRecordedYet(),
      audit,
      () => new Date('2026-12-07T08:00:00Z'),
      logger,
    );
  const job = (generator = generatorWith()) =>
    new RefreshAuthorityRequirementsJob(database, generator);

  const auditsOf = async (projectId: string): Promise<number> => {
    const result = await postgres.adminPool.query<{ n: number }>(
      `select count(*)::int as n from audit_event where record_id = $1 and action = 'authority_requirement.generated'`,
      [projectId],
    );
    return result.rows[0]?.n ?? -1;
  };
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

  /**
   * Holds each run right after it read the rows until the other has read them too. With the advisory
   * lock the second run cannot get that far, so the first gives up waiting and commits. Without it,
   * both plan the same inserts and the unique key fires.
   */
  class MeetingAfterList extends AuthorityRequirementRepository {
    private arrived = 0;
    private meet: () => void = () => undefined;
    private readonly bothArrived = new Promise<void>((resolve) => {
      this.meet = resolve;
    });

    override async list(
      ...args: Parameters<AuthorityRequirementRepository['list']>
    ): ReturnType<AuthorityRequirementRepository['list']> {
      const rows = await super.list(...args);
      this.arrived += 1;
      if (this.arrived === 2) this.meet();
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        this.bothArrived,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 1_000);
        }),
      ]);
      clearTimeout(timer);
      return rows;
    }
  }

  it('serialises_two_runs_at_once_so_the_unique_key_never_fires', async () => {
    const generator = generatorWith(new MeetingAfterList());
    const [first, second] = await Promise.all([
      job(generator).run(input(TENANT_B, PROJECT_B1)),
      job(generator).run(input(TENANT_B, PROJECT_B1)),
    ]);
    expect(first.inserted + second.inserted).toBe(total);
    expect(await rowsOf(TENANT_B, PROJECT_B1)).toHaveLength(total);
    expect(await auditsOf(PROJECT_B1)).toBe(1);
  });

  const columnsOf = async (key: string) => {
    const result = await postgres.adminPool.query<{
      decision: string;
      rule_withdrawn_on: string | null;
      applicability: string;
      obtained_by_org_id: string | null;
    }>(
      `select decision, rule_withdrawn_on::text, applicability, obtained_by_org_id
         from authority_requirements where project_id = $1 and requirement_key = $2`,
      [PROJECT_A2, key],
    );
    return result.rows[0];
  };
  const patch = (key: string, set: string) =>
    postgres.adminPool.query(
      `update authority_requirements set ${set} where project_id = $1 and requirement_key = $2`,
      [PROJECT_A2, key],
    );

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

  /** Commits a person's change on another connection, right after the generator read the rows. */
  class PersonActsAfterList extends AuthorityRequirementRepository {
    constructor(private readonly act: () => Promise<unknown>) {
      super();
    }
    override async list(
      ...args: Parameters<AuthorityRequirementRepository['list']>
    ): ReturnType<AuthorityRequirementRepository['list']> {
      const rows = await super.list(...args);
      await this.act();
      return rows;
    }
  }

  it('does_not_overwrite_a_waiver_made_while_it_was_withdrawing', async () => {
    await seedRow(postgres, TENANT_A, PROJECT_A2, 800, { requirement_key: 'left_the_pack' });
    const repository = new PersonActsAfterList(() => patch('left_the_pack', `decision = 'waived'`));
    const result = await job(generatorWith(repository)).run(input(TENANT_A, PROJECT_A2));
    expect(result.withdrawn).toBe(0);
    expect((await columnsOf('left_the_pack'))?.decision).toBe('waived');
  });

  it('does_not_overwrite_an_answer_given_while_it_was_recomputing', async () => {
    const key = 'demo_preliminary_design_approval';
    await patch(key, `applicability = 'unanswered', obtained_by_org_id = null`);
    const repository = new PersonActsAfterList(() =>
      patch(
        key,
        `applicability = 'not_applicable', applicability_by = '${ORG_A}', obtained_by_reason = 'host'`,
      ),
    );
    await job(generatorWith(repository)).run(input(TENANT_A, PROJECT_A2));
    expect(await columnsOf(key)).toMatchObject({
      applicability: 'not_applicable',
      obtained_by_org_id: null,
    });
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
