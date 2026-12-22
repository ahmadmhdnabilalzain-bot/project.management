import type { ProjectStage } from '@pm/policy';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { DatabaseProjectStageReader } from '../src/platform/authz/project-stage-reader.js';
import type { Database } from '../src/platform/database/database.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { MoneyGuard } from '../src/platform/money-guard/index.js';
import { ProjectStageMoveError } from '../src/platform/project-stages/project-stage-move.error.js';
import { ProjectStages } from '../src/platform/project-stages/project-stages.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// The stage of a project: what the database enforces (only the log moves it) and the one writer.

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_TENANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ACTOR = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const EVIDENCE = { kind: 'participant', id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' };
const projectId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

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

async function newProject(): Promise<string> {
  const id = projectId(nextProject++);
  await postgres.adminPool.query(
    `insert into projects (id, tenant_id, name) values ($1, $2, 'P')`,
    [id, TENANT],
  );
  return id;
}

/** Runs as the application, in a transaction scoped to the project, as a module does. */
const scoped = <T>(project: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
  database.withScope({ tenantId: TENANT, projectId: project, partyOrgId: ORG }, fn);

const move = (project: string) => ({
  tenantId: TENANT,
  projectId: project,
  evidence: EVIDENCE,
  actorId: ACTOR,
});

const advance = (project: string, to: ProjectStage) =>
  scoped(project, (tx) => stages.advance(tx, { ...move(project), to }));

const stageOf = (project: string) =>
  new DatabaseProjectStageReader(database).stageOf(TENANT, project);

async function historyOf(project: string) {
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
}

const rejectsWith = (constraint: string): unknown => expect.objectContaining({ constraint });

describe('ProjectStages', () => {
  it('moves a project one stage at a time and records each move', async () => {
    const project = await newProject();

    await expect(advance(project, 'design')).resolves.toBe(true);
    await expect(advance(project, 'tender')).resolves.toBe(true);

    await expect(stageOf(project)).resolves.toBe('tender');
    await expect(historyOf(project)).resolves.toEqual([
      'appointment>design:guard_met',
      'design>tender:guard_met',
    ]);
  });

  it('does nothing when the project is already there or further', async () => {
    const project = await newProject();
    await advance(project, 'design');

    await expect(advance(project, 'design')).resolves.toBe(false);
    await expect(advance(project, 'appointment')).resolves.toBe(false);

    await expect(historyOf(project)).resolves.toHaveLength(1);
  });

  it('refuses to skip a stage', async () => {
    const project = await newProject();

    await expect(advance(project, 'tender')).rejects.toBeInstanceOf(ProjectStageMoveError);
    await expect(stageOf(project)).resolves.toBe('appointment');
  });

  it('reopens design from tender only, with a reason that holds no amount', async () => {
    const project = await newProject();
    await advance(project, 'design');
    const reopen = (reason: string) =>
      scoped(project, (tx) => stages.reopenDesign(tx, { ...move(project), reason }));

    await expect(reopen('Scope changed')).rejects.toBeInstanceOf(ProjectStageMoveError);
    await advance(project, 'tender');
    await expect(reopen('Over budget by AED 40,000')).rejects.toMatchObject({ status: 422 });
    await reopen('Scope changed');

    await expect(stageOf(project)).resolves.toBe('design');
    expect((await historyOf(project)).at(-1)).toBe('tender>design:reopened');
  });

  it('writes an audit event with each move', async () => {
    const project = await newProject();
    await advance(project, 'design');

    const { rows } = await postgres.adminPool.query<{ action: string }>(
      'select action from audit_event where record_id = $1',
      [project],
    );
    expect(rows).toEqual([{ action: 'project.stage_advanced' }]);
  });

  it('lets only one of two concurrent moves from the same stage happen', async () => {
    const project = await newProject();

    const results = await Promise.all([advance(project, 'design'), advance(project, 'design')]);

    expect(results.filter(Boolean)).toHaveLength(1);
    await expect(historyOf(project)).resolves.toHaveLength(1);
  });
});

describe('the database, whatever the code does', () => {
  /** A raw statement as the application, past the writer class. */
  const asApp = (project: string, statement: SQL) =>
    scoped(project, async (tx) => {
      await tx.execute(statement);
    });
  const logRow = (project: string, from: string, to: string) =>
    sql`insert into project_stage_transitions
      (tenant_id, project_id, from_stage, to_stage, reason_code, evidence_kind, evidence_id)
      values (${TENANT}, ${project}, ${from}, ${to}, 'guard_met', 'participant', ${EVIDENCE.id})`;
  const refusedBy = (constraint: string) => ({ cause: rejectsWith(constraint) });

  it('forces row-level security on the history, so the table owner is bound too', async () => {
    const { rows } = await postgres.adminPool.query(
      `select relrowsecurity, relforcerowsecurity from pg_class
        where relname = 'project_stage_transitions'`,
    );

    expect(rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });

  it('refuses a direct update of the stage, also by the table owner', async () => {
    const project = await newProject();
    const update = `update projects set stage = 'design' where id = $1`;

    await expect(
      asApp(project, sql`update projects set stage = 'design' where id = ${project}`),
    ).rejects.toMatchObject(refusedBy('projects_stage_moves_by_log'));
    await expect(postgres.adminPool.query(update, [project])).rejects.toEqual(
      rejectsWith('projects_stage_moves_by_log'),
    );
  });

  it('refuses a direct update that replays a move made earlier in the transaction', async () => {
    const project = await newProject();
    await advance(project, 'design');

    await expect(
      scoped(project, async (tx) => {
        await stages.advance(tx, { ...move(project), to: 'tender' });
        await stages.reopenDesign(tx, { ...move(project), reason: 'Scope changed' });
        await tx.execute(sql`update projects set stage = 'tender' where id = ${project}`);
      }),
    ).rejects.toMatchObject(refusedBy('projects_stage_moves_by_log'));
  });

  it('refuses an update from inside another trigger when the log has no such move', async () => {
    const project = await newProject();
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query('create temporary table detour (project uuid) on commit drop');
      await client.query(`create function pg_temp.detour() returns trigger language plpgsql as
        $$ begin update public.projects set stage = 'design' where id = new.project; return new; end $$`);
      await client.query(
        'create trigger detour after insert on detour for each row execute function pg_temp.detour()',
      );

      await expect(client.query('insert into detour values ($1)', [project])).rejects.toEqual(
        rejectsWith('projects_stage_moves_by_log'),
      );
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('refuses a new project at any stage but appointment', async () => {
    await expect(
      postgres.adminPool.query(
        `insert into projects (tenant_id, name, stage) values ($1, 'P', 'construction')`,
        [TENANT],
      ),
    ).rejects.toEqual(rejectsWith('projects_stage_starts_at_appointment'));
  });

  it('refuses a log row that does not start at the current stage', async () => {
    const project = await newProject();

    await expect(asApp(project, logRow(project, 'design', 'tender'))).rejects.toMatchObject(
      refusedBy('project_stage_transitions_from_current'),
    );
  });

  it('refuses a move that is not on the list', async () => {
    const project = await newProject();

    await expect(
      asApp(project, logRow(project, 'appointment', 'construction')),
    ).rejects.toMatchObject(refusedBy('project_stage_transitions_move_legal'));
    await expect(stageOf(project)).resolves.toBe('appointment');
  });

  it('keeps the history append-only for the application and the owner', async () => {
    const project = await newProject();
    await advance(project, 'design');
    const erase = 'delete from project_stage_transitions where project_id = $1';

    await expect(asApp(project, sql`delete from project_stage_transitions`)).rejects.toMatchObject({
      cause: expect.objectContaining({ code: '42501' }) as unknown,
    });
    await expect(postgres.adminPool.query(erase, [project])).rejects.toEqual(
      rejectsWith('project_stage_transitions_append_only'),
    );
  });

  it('cannot move a project of another tenant or of another project scope', async () => {
    const mine = await newProject();
    const other = await newProject();

    await expect(asApp(mine, logRow(other, 'appointment', 'design'))).rejects.toMatchObject({
      cause: expect.objectContaining({ code: '42501' }) as unknown,
    });
    await expect(stageOf(other)).resolves.toBe('appointment');
    await expect(
      new DatabaseProjectStageReader(database).stageOf(OTHER_TENANT, mine),
    ).resolves.toBeUndefined();
  });
});
