import type { ProjectStage } from '@pm/policy';
import type { sql } from 'drizzle-orm';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, expect, vi } from 'vitest';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { DatabaseProjectStageReader } from '../../src/platform/authz/project-stage-reader.js';
import type { Database } from '../../src/platform/database/database.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { MoneyGuard } from '../../src/platform/money-guard/index.js';
import { ProjectStages } from '../../src/platform/project-stages/project-stages.js';
import { startMigratedPostgres, type MigratedPostgres } from './migrated-postgres.js';

export const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const OTHER_TENANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const ACTOR = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const EVIDENCE = { kind: 'participant', id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' };

export const rejectsWith = (constraint: string): unknown => expect.objectContaining({ constraint });
/** The same, for an error Drizzle wraps. */
export const refusedByConstraint = (constraint: string) => ({ cause: rejectsWith(constraint) });

/**
 * A migrated database with one tenant and the stage writer, for the project-stage test files.
 * Call it once at the top of a file: it registers the start and stop hooks.
 */
export function useStageDatabase() {
  let postgres: MigratedPostgres;
  let database: Database;
  let stages: ProjectStages;
  let nextProject = 1;

  beforeAll(async () => {
    postgres = await startMigratedPostgres();
    await postgres.adminPool.query(
      `insert into tenants (id, name) values ($1, 'Tenant'), ($2, 'Other')`,
      [TENANT, OTHER_TENANT],
    );
    database = postgres.createAppDatabase(4);
    stages = new ProjectStages(new AuditWriter(), new MoneyGuard({ warn: () => undefined }));
  });

  afterAll(async () => {
    await postgres.stop();
  });

  /** Runs as the application, in a transaction scoped to the project, as a module does. */
  const scoped = <T>(project: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
    database.withScope({ tenantId: TENANT, projectId: project, partyOrgId: ORG }, fn);

  const move = (project: string) => ({
    tenantId: TENANT,
    projectId: project,
    evidence: EVIDENCE,
    actorId: ACTOR,
  });

  const stateOf = (tenantId: string, project: string) =>
    new DatabaseProjectStageReader(database).stateOf({
      tenantId,
      projectId: project,
      partyOrgId: ORG,
    });

  return {
    get adminPool() {
      return postgres.adminPool;
    },
    get stages() {
      return stages;
    },
    scoped,
    move,
    stateOf,
    stageOf: async (project: string) => (await stateOf(TENANT, project))?.stage,
    advance: (project: string, to: ProjectStage) =>
      scoped(project, (tx) => stages.advance(tx, { ...move(project), to })),

    async newProject(): Promise<string> {
      const id = `00000000-0000-4000-8000-${String(nextProject++).padStart(12, '0')}`;
      await postgres.adminPool.query(
        `insert into projects (id, tenant_id, name) values ($1, $2, 'P')`,
        [id, TENANT],
      );
      return id;
    },

    async historyOf(project: string): Promise<string[]> {
      const { rows } = await postgres.adminPool.query<{
        from_stage: string;
        to_stage: string;
        reason_code: string;
      }>(
        `select from_stage, to_stage, reason_code from project_stage_transitions
          where project_id = $1 order by changed_at`,
        [project],
      );
      return rows.map((row) => `${row.from_stage}>${row.to_stage}:${row.reason_code}`);
    },

    /** A raw statement as the application, past the writer class. */
    asApp: (project: string, statement: ReturnType<typeof sql>) =>
      scoped(project, async (tx) => {
        await tx.execute(statement);
      }),

    /** Holds a connection of its own, for tests that need two transactions at once. */
    async withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
      const client = await postgres.adminPool.connect();
      try {
        await client.query('begin');
        return await fn(client);
      } finally {
        await client.query('rollback');
        client.release();
      }
    },

    /** Resolves once `count` backends are waiting for a lock. */
    async lockWaiters(count: number): Promise<void> {
      await vi.waitFor(
        async () => {
          const { rows } = await postgres.adminPool.query<{ waiting: string }>(
            `select count(*) as waiting from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`,
          );
          expect(Number(rows[0]?.waiting)).toBe(count);
        },
        { timeout: 10_000, interval: 25 },
      );
    },
  };
}

export const insertMove = (
  client: PoolClient,
  project: string,
  from: string,
  to: string,
  at?: string,
) =>
  client.query(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id, changed_at)
     values ($1, $2, $3, $4, $5, 'Because', 'participant', $6, coalesce($7::timestamptz, now()))`,
    [
      TENANT,
      project,
      from,
      to,
      from === 'tender' && to === 'design' ? 'reopened' : 'guard_met',
      EVIDENCE.id,
      at ?? null,
    ],
  );

/** An update of the stage made from inside another trigger, so its depth alone allows it. */
export async function detourTo(
  client: PoolClient,
  project: string,
  stage: ProjectStage,
): Promise<void> {
  await client.query('create temporary table detour (project uuid, stage text) on commit drop');
  await client.query(`create function pg_temp.detour() returns trigger language plpgsql as
    $$ begin update public.projects set stage = new.stage where id = new.project; return new; end $$`);
  await client.query(
    'create trigger detour after insert on detour for each row execute function pg_temp.detour()',
  );
  await client.query('insert into detour values ($1, $2)', [project, stage]);
}
