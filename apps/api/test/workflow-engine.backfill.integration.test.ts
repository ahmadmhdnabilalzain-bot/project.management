import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyAllMigrations } from './support/apply-migrations.js';
import { startPostgres, type PostgresFixture } from './support/infrastructure.js';

/** Migrations 0014 and 0046 on a database that already holds workflow rows written under 0011. */
const DRIZZLE_DIR = fileURLToPath(new URL('../drizzle', import.meta.url));
const AUTHOR = randomUUID();
const SECOND = randomUUID();
const REVIEWER = randomUUID();
const ORG = randomUUID();
const OTHER_ORG = randomUUID();

let postgres: PostgresFixture;
let scratch: string;
let databases = 0;

beforeAll(async () => {
  postgres = await startPostgres();
  scratch = mkdtempSync(join(tmpdir(), 'workflow-backfill-'));
});

afterAll(async () => {
  rmSync(scratch, { recursive: true, force: true });
  await postgres.stop();
});

/** A database at 0011 holding a closed first revision, an open second one and one decision. */
async function databaseAt0011(candidates: readonly { organisationId: string }[], cycle = 1) {
  databases += 1;
  const name = `backfill_${String(databases)}`;
  await postgres.adminPool.query(`create database ${name} owner pm_migrator`);
  const urlOf = (base: string): string => {
    const url = new URL(base);
    url.pathname = `/${name}`;
    return url.toString();
  };
  const owner = new pg.Pool({ connectionString: urlOf(postgres.urlFor('pm_migrator')), max: 2 });
  const admin = new pg.Pool({
    connectionString: urlOf(postgres.adminPool.options.connectionString ?? ''),
    max: 2,
  });
  const drizzleDir = join(scratch, name);
  cpSync(DRIZZLE_DIR, drizzleDir, { recursive: true });
  // Drafts are not part of this test, and applyAllMigrations, which runs twice here, replays them.
  rmSync(join(drizzleDir, 'drafts'), { recursive: true, force: true });
  const journalPath = join(drizzleDir, 'meta', '_journal.json');
  const journal = readFileSync(journalPath, 'utf8');
  const migrateTo = async (last: number): Promise<void> => {
    const parsed = JSON.parse(journal) as { entries: { idx: number }[] };
    parsed.entries = parsed.entries.filter((entry) => entry.idx <= last);
    writeFileSync(journalPath, JSON.stringify(parsed));
    await applyAllMigrations(owner, { drizzleDir });
    writeFileSync(journalPath, journal);
  };
  await migrateTo(11);

  const [tenant, project, record, first, second, step] = Array.from({ length: 6 }, () =>
    randomUUID(),
  );
  await admin.query(`insert into tenants (id, name) values ($1, 'T')`, [tenant]);
  await admin.query(`insert into projects (id, tenant_id, name) values ($1, $2, 'P')`, [
    project,
    tenant,
  ]);
  const instance = (id: string | undefined, submitter: string, previous: string | null) =>
    admin.query(
      `insert into workflow_instance (id, tenant_id, project_id, record_type, record_id, template_key, template_version,
         cycle, status, submitter_id, submitter_organisation_id, facts_public, plan, extra_constraints, deemed_provision,
         row_version, previous_instance_id)
       values ($1, $2, $3, 'submittal', $4, 'wf.backfill', 1, $8, 'open', $5, $6, '{}', '{}', '[]', false, 1, $7)`,
      [id, tenant, project, record, submitter, ORG, previous, previous === null ? 1 : cycle],
    );
  await admin.query(
    `insert into workflow_template_version (tenant_id, template_key, version, definition, definition_hash)
     values ($1, 'wf.backfill', 1, '{}', repeat('a', 64))`,
    [tenant],
  );
  await instance(first, AUTHOR, null);
  const people = candidates.map((candidate) => ({ userId: REVIEWER, ...candidate }));
  await admin.query(
    `insert into workflow_step (id, tenant_id, project_id, instance_id, step_key, stage_index, cycle, status,
       candidates, opened_at, outcome, decided_by, decided_at, row_version)
     values ($1, $2, $3, $4, 'review', 0, 1, 'decided', $5, now(), 'approved', $6, now(), 2)`,
    [step, tenant, project, first, JSON.stringify(people), REVIEWER],
  );
  await admin.query(
    `insert into workflow_decision (tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, outcome, decided_at)
     values ($1, $2, $3, $4, 'review', 1, $5, 'approved', now())`,
    [tenant, project, first, step, REVIEWER],
  );
  await admin.query(
    `update workflow_instance set status = 'closed', close_outcome = 'approved', closed_by = 'user' where id = $1`,
    [first],
  );
  await instance(second, SECOND, first ?? null);
  return {
    admin,
    ids: { record, first, second, step },
    migrateTo,
    migrate: () => applyAllMigrations(owner, { drizzleDir }),
    close: () => Promise.all([owner.end(), admin.end()]),
  };
}

describe('migration 0014 on existing rows', () => {
  it('fills the submitters along the chain and the organisation of each decision', async () => {
    const database = await databaseAt0011([{ organisationId: ORG }]);
    try {
      await database.migrate();
      const instances = await database.admin.query<{ submitter_ids: string[] }>(
        `select submitter_ids from workflow_instance order by previous_instance_id nulls first`,
      );
      expect(instances.rows.map((row) => [...row.submitter_ids].sort())).toEqual([
        [AUTHOR],
        [AUTHOR, SECOND].sort(),
      ]);
      const decisions = await database.admin.query(
        `select actor_organisation_id from workflow_decision`,
      );
      expect(decisions.rows).toEqual([{ actor_organisation_id: ORG }]);
      // The window the backfill opened is shut again.
      const guards = await database.admin.query(
        `select (select bool_and(relforcerowsecurity) from pg_class
                  where relname in ('workflow_instance', 'workflow_decision')) as forced,
                (select bool_and(tgenabled = 'A') from pg_trigger
                  where tgname = 'workflow_decision_append_only') as append_only,
                (select bool_and(tgenabled = 'O') from pg_trigger
                  where tgname = 'workflow_instance_closed_terminal') as closed_terminal`,
      );
      expect(guards.rows).toEqual([{ forced: true, append_only: true, closed_terminal: true }]);
    } finally {
      await database.close();
    }
  });

  it('stops when a decision could belong to either of two organisations', async () => {
    const database = await databaseAt0011([{ organisationId: ORG }, { organisationId: OTHER_ORG }]);
    try {
      await expect(database.migrate()).rejects.toHaveProperty(
        'cause.message',
        expect.stringMatching(/workflow_decision_actor_organisation/),
      );
      // The whole migration rolled back.
      const added = await database.admin.query(
        `select 1 from information_schema.columns where column_name in ('submitter_ids', 'actor_organisation_id')`,
      );
      expect(added.rows).toEqual([]);
    } finally {
      await database.close();
    }
  });

  it('stops when an earlier cycle had a submitter the rows no longer name', async () => {
    const database = await databaseAt0011([{ organisationId: ORG }], 2);
    try {
      await expect(database.migrate()).rejects.toHaveProperty(
        'cause.message',
        expect.stringMatching(/submitter_ids/),
      );
      // The whole migration rolled back.
      const added = await database.admin.query(
        `select 1 from information_schema.columns where column_name in ('submitter_ids', 'actor_organisation_id')`,
      );
      expect(added.rows).toEqual([]);
    } finally {
      await database.close();
    }
  });
});

describe('migration 0046 on existing rows', () => {
  it('fills the template version of each step and who acted in the instances before', async () => {
    const database = await databaseAt0011([{ organisationId: ORG }]);
    try {
      await database.migrate();
      const steps = await database.admin.query(`select template_version from workflow_step`);
      expect(steps.rows).toEqual([{ template_version: 1 }]);
      const instances = await database.admin.query(
        `select id, prior_actors from workflow_instance order by previous_instance_id nulls first`,
      );
      expect(instances.rows).toEqual([
        { id: database.ids.first, prior_actors: [] },
        {
          id: database.ids.second,
          prior_actors: [
            { stepKey: 'review', actorId: REVIEWER },
            { stepKey: null, actorId: AUTHOR },
          ],
        },
      ]);
      // The window the backfill opened is shut again, for all three table families.
      const guards = await database.admin.query(
        `select (select count(*)::int from pg_class where relforcerowsecurity
                    and relname ~ '^(grt_|con_)?workflow_(instance|step|decision)$') as forced,
                (select count(*)::int from pg_trigger where tgenabled = 'O'
                    and tgname ~ '^(grt_|con_)?workflow_(instance_closed_terminal|step_parent_open)$') as guarded`,
      );
      expect(guards.rows).toEqual([{ forced: 9, guarded: 6 }]);
    } finally {
      await database.close();
    }
  });

  it('reads the whole chain, in each of the three table families', async () => {
    const database = await databaseAt0011([{ organisationId: ORG }]);
    const [third, sharedContract] = [randomUUID(), randomUUID()];
    const { admin, ids } = database;
    // Copies rows as they are: the guards of the grant and contract tables are not under test.
    const client = await database.migrateTo(45).then(() => admin.connect());
    const copy = async (from: string, to: string, changed: Record<string, string | null>) => {
      const columns = await client.query<{ name: string }>(
        `select column_name as name from information_schema.columns where table_name = $1
          and (column_name = any($3) or column_name in
            (select column_name from information_schema.columns where table_name = $2))`,
        [to, from, Object.keys(changed)],
      );
      const names = columns.rows.map((column) => column.name);
      const values = names.map((name) => {
        const value = changed[name];
        if (value === undefined) return `"${name}"`;
        return value === null ? 'null' : `'${value}'`;
      });
      await client.query(
        `insert into ${to} (${names.map((name) => `"${name}"`).join(', ')})
         select ${values.join(', ')} from ${from}
          where ${from === to ? `id = '${ids.second ?? ''}'` : 'true'}`,
      );
    };
    try {
      try {
        await client.query(`set session_replication_role = replica`);
        await client.query(
          `update workflow_instance set status = 'closed', close_outcome = 'approved', closed_by = 'user' where id = $1`,
          [ids.second],
        );
        await copy('workflow_instance', 'workflow_instance', {
          id: third,
          previous_instance_id: ids.second ?? null,
          status: 'open',
          close_outcome: null,
          closed_by: null,
        });
        for (const table of ['instance', 'step', 'decision']) {
          await copy(`workflow_${table}`, `grt_workflow_${table}`, {
            record_type: 'submittal',
            record_id: ids.record ?? null,
          });
          await copy(`workflow_${table}`, `con_workflow_${table}`, { contract_id: sharedContract });
        }
      } finally {
        client.release(true);
      }
      await database.migrate();
      for (const family of ['', 'grt_', 'con_']) {
        const actors = await admin.query<{ prior_actors: unknown[] }>(
          `select prior_actors from ${family}workflow_instance where id = $1`,
          [third],
        );
        const expected = [
          { stepKey: 'review', actorId: REVIEWER },
          ...[AUTHOR, SECOND].sort().map((actorId) => ({ stepKey: null, actorId })),
        ];
        expect(actors.rows, family).toEqual([{ prior_actors: expected }]);
        const steps = await admin.query(`select template_version from ${family}workflow_step`);
        expect(steps.rows, family).toEqual([{ template_version: 1 }]);
      }
    } finally {
      await database.close();
    }
  });

  it('stops when a step of an earlier cycle does not say which version it ran on', async () => {
    const database = await databaseAt0011([{ organisationId: ORG }]);
    try {
      await database.migrateTo(45);
      await database.admin.query(
        `insert into workflow_step (id, tenant_id, project_id, instance_id, step_key, stage_index, cycle, status,
           candidates, opened_at, outcome, decided_by, decided_at, row_version)
         select gen_random_uuid(), tenant_id, project_id, $1, step_key, stage_index, 1, status,
                candidates, opened_at, outcome, decided_by, decided_at, row_version
           from workflow_step where id = $2`,
        [database.ids.second, database.ids.step],
      );
      await database.admin.query(`update workflow_instance set cycle = 2 where id = $1`, [
        database.ids.second,
      ]);
      await expect(database.migrate()).rejects.toHaveProperty(
        'cause',
        expect.objectContaining({
          message: expect.stringMatching(
            /1 step\(s\) of an earlier cycle in workflow_step/,
          ) as string,
          hint: expect.stringMatching(/s\.cycle <> i\.cycle/) as string,
        }),
      );
      // The whole migration rolled back.
      const added = await database.admin.query(
        `select 1 from information_schema.columns where column_name = 'prior_actors'`,
      );
      expect(added.rows).toEqual([]);
    } finally {
      await database.close();
    }
  });
});
