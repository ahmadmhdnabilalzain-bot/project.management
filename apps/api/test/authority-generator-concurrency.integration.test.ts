import { DEMO_AUTHORITY_PACK } from '@pm/rules';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthorityRequirementRepository } from '../src/modules/authority-approvals/authority-requirement.repository.js';
import type { Database } from '../src/platform/database/database.js';
import { generatorHarness } from './support/authority-generator-postgres.js';
import {
  ORG_A,
  PROJECT_A2,
  PROJECT_B1,
  seedRow,
  seedTenantsAndProjects,
  TENANT_A,
  TENANT_B,
} from './support/authority-requirements.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// The generator while something else happens: a second run, or a person answering or waiving a row
// between its read and its write. Real Postgres, separate connections.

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

describe('the generator beside other writers', () => {
  const { generatorWith, job, input, columnsOf, patch, auditsOf, rowsOf } = generatorHarness(
    () => ({
      postgres,
      database,
    }),
  );
  const total = DEMO_AUTHORITY_PACK.rules.length;

  beforeAll(async () => {
    await job().run(input(TENANT_A, PROJECT_A2));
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

  it('does_not_recompute_a_row_waived_while_it_was_running', async () => {
    const key = 'demo_preliminary_design_approval';
    await patch(
      key,
      `decision = 'open', applicability = 'unanswered', applicability_by = null, obtained_by_reason = null`,
    );
    const repository = new PersonActsAfterList(() => patch(key, `decision = 'waived'`));
    const result = await job(generatorWith(repository)).run(input(TENANT_A, PROJECT_A2));
    expect(result.updated).toBe(0);
    expect(await columnsOf(key)).toMatchObject({
      decision: 'waived',
      applicability: 'unanswered',
    });
  });

  it('waits_for_a_waiver_still_uncommitted_and_then_leaves_the_row_alone', async () => {
    await seedRow(postgres, TENANT_A, PROJECT_A2, 801, { requirement_key: 'being_waived' });
    const person = await postgres.adminPool.connect();
    try {
      await person.query('begin');
      await person.query(
        `update authority_requirements set decision = 'waived' where project_id = $1 and requirement_key = 'being_waived'`,
        [PROJECT_A2],
      );
      // It reads the row as open, then meets the person's row lock on its way to withdraw it.
      const run = job().run(input(TENANT_A, PROJECT_A2));
      await expect
        .poll(async () => {
          const waiting = await postgres.adminPool.query(
            `select 1 from pg_stat_activity where usename = 'pm_app' and wait_event_type = 'Lock'`,
          );
          return waiting.rows.length;
        })
        .toBeGreaterThan(0);
      await person.query('commit');
      expect((await run).withdrawn).toBe(0);
    } finally {
      person.release();
    }
    expect((await columnsOf('being_waived'))?.decision).toBe('waived');
  });
});
