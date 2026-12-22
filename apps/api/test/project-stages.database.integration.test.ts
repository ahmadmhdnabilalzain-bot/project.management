import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  EVIDENCE,
  OTHER_TENANT,
  TENANT,
  detourTo,
  insertMove,
  refusedByConstraint,
  rejectsWith,
  useStageDatabase,
} from './support/project-stages-harness.js';

// What the database itself enforces for the project stage, whatever the code does, and its locks.

const db = useStageDatabase();

describe('the database, whatever the code does', () => {
  const logRow = (project: string, from: string, to: string) =>
    sql`insert into project_stage_transitions
      (tenant_id, project_id, from_stage, to_stage, reason_code, evidence_kind, evidence_id)
      values (${TENANT}, ${project}, ${from}, ${to}, 'guard_met', 'participant', ${EVIDENCE.id})`;

  it('forces row-level security on the history, so the table owner is bound too', async () => {
    const { rows } = await db.adminPool.query(
      `select relrowsecurity, relforcerowsecurity from pg_class
        where relname = 'project_stage_transitions'`,
    );

    expect(rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });

  it('refuses a direct update of the stage, also by the table owner', async () => {
    const project = await db.newProject();
    const update = `update projects set stage = 'design' where id = $1`;

    await expect(
      db.asApp(project, sql`update projects set stage = 'design' where id = ${project}`),
    ).rejects.toMatchObject(refusedByConstraint('projects_stage_moves_by_log'));
    await expect(db.adminPool.query(update, [project])).rejects.toEqual(
      rejectsWith('projects_stage_moves_by_log'),
    );
  });

  it('refuses a direct update that replays a move made earlier in the transaction', async () => {
    const project = await db.newProject();
    await db.advance(project, 'design');

    await expect(
      db.scoped(project, async (tx) => {
        await db.stages.advance(tx, { ...db.move(project), to: 'tender' });
        await db.stages.reopenDesign(tx, { ...db.move(project), reason: 'Scope changed' });
        await tx.execute(sql`update projects set stage = 'tender' where id = ${project}`);
      }),
    ).rejects.toMatchObject(refusedByConstraint('projects_stage_moves_by_log'));
  });

  it('refuses an update from inside another trigger when the log has no such move', async () => {
    const project = await db.newProject();
    const client = await db.adminPool.connect();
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
      db.adminPool.query(
        `insert into projects (tenant_id, name, stage) values ($1, 'P', 'construction')`,
        [TENANT],
      ),
    ).rejects.toEqual(rejectsWith('projects_stage_starts_at_appointment'));
  });

  it('refuses a log row that does not start at the current stage', async () => {
    const project = await db.newProject();

    await expect(db.asApp(project, logRow(project, 'design', 'tender'))).rejects.toMatchObject(
      refusedByConstraint('project_stage_transitions_from_current'),
    );
  });

  it('refuses a move that is not on the list', async () => {
    const project = await db.newProject();

    await expect(
      db.asApp(project, logRow(project, 'appointment', 'construction')),
    ).rejects.toMatchObject(refusedByConstraint('project_stage_transitions_move_legal'));
    await expect(db.stageOf(project)).resolves.toBe('appointment');
  });

  it('keeps the history append-only for the application and the owner', async () => {
    const project = await db.newProject();
    await db.advance(project, 'design');
    const erase = 'delete from project_stage_transitions where project_id = $1';

    await expect(
      db.asApp(project, sql`delete from project_stage_transitions`),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ code: '42501' }) as unknown,
    });
    await expect(db.adminPool.query(erase, [project])).rejects.toEqual(
      rejectsWith('project_stage_transitions_append_only'),
    );
  });

  it('cannot move a project of another tenant or of another project scope', async () => {
    const mine = await db.newProject();
    const other = await db.newProject();

    await expect(db.asApp(mine, logRow(other, 'appointment', 'design'))).rejects.toMatchObject({
      cause: expect.objectContaining({ code: '42501' }) as unknown,
    });
    await expect(db.stageOf(other)).resolves.toBe('appointment');
    await expect(db.stateOf(OTHER_TENANT, mine)).resolves.toBeUndefined();
  });
});

describe('locks', () => {
  it('moves a stage while another transaction holds a new child of the project', async () => {
    const project = await db.newProject();

    await db.withClient(async (client) => {
      // The foreign key of the child takes KEY SHARE on the project row until the commit.
      await client.query(
        `insert into record_number_issue (tenant_id, project_id, series, number)
         values ($1, $2, 'DWG', 'X-1')`,
        [TENANT, project],
      );

      await expect(
        db.scoped(project, async (tx) => {
          await tx.execute(sql`set local lock_timeout = '3s'`);
          return db.stages.advance(tx, { ...db.move(project), to: 'design' });
        }),
      ).resolves.toBe(true);
    });
  });

  it('answers the second of two waiting moves with false, not with an error', async () => {
    const project = await db.newProject();
    let moves: Promise<boolean[]> = Promise.resolve([]);

    await db.withClient(async (client) => {
      await client.query('select 1 from projects where id = $1 for no key update', [project]);
      moves = Promise.all([db.advance(project, 'design'), db.advance(project, 'design')]);
      await db.lockWaiters(2);
    });

    expect((await moves).sort()).toEqual([false, true]);
  });

  it('refuses a second raw move that waited on the first', async () => {
    const project = await db.newProject();
    let second: Promise<unknown> = Promise.resolve();

    await db.withClient(async (first) => {
      await insertMove(first, project, 'appointment', 'design');
      // Through the application's pool: the test's own pool is needed to watch the wait.
      second = db.scoped(project, async (tx) => {
        await tx.execute(sql`insert into project_stage_transitions
          (tenant_id, project_id, from_stage, to_stage, reason_code, evidence_kind, evidence_id)
          values (${TENANT}, ${project}, 'appointment', 'design', 'guard_met', 'participant',
            ${EVIDENCE.id})`);
      });
      second.catch(() => undefined);
      await db.lockWaiters(1);
      await first.query('commit');
    });

    await expect(second).rejects.toMatchObject(
      refusedByConstraint('project_stage_transitions_from_current'),
    );
    await expect(db.historyOf(project)).resolves.toHaveLength(1);
  });
});

describe('what the history cannot be made to say', () => {
  it('stamps the time itself', async () => {
    const project = await db.newProject();

    await db.withClient(async (client) => {
      await insertMove(client, project, 'appointment', 'design', '2000-01-01T00:00:00Z');
      const { rows } = await client.query<{ stamped: boolean }>(
        `select changed_at = now() as stamped from project_stage_transitions
          where project_id = $1`,
        [project],
      );

      expect(rows).toEqual([{ stamped: true }]);
    });
  });

  it('does not let an earlier transaction’s move be replayed', async () => {
    const project = await db.newProject();
    await db.advance(project, 'design');
    await db.advance(project, 'tender');
    await db.scoped(project, (tx) =>
      db.stages.reopenDesign(tx, { ...db.move(project), reason: 'Scope changed' }),
    );

    await db.withClient(async (client) => {
      await expect(detourTo(client, project, 'tender')).rejects.toEqual(
        rejectsWith('projects_stage_moves_by_log'),
      );
    });
  });

  it('wants a log row from the stage the project is leaving', async () => {
    const project = await db.newProject();

    await db.withClient(async (client) => {
      await insertMove(client, project, 'appointment', 'design');
      await insertMove(client, project, 'design', 'tender');

      await expect(detourTo(client, project, 'design')).rejects.toEqual(
        rejectsWith('projects_stage_moves_by_log'),
      );
    });
  });
});
