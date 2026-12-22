import type { ProjectStage } from '@pm/policy';
import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { RequestValidationError } from '../src/platform/errors/request-validation.error.js';
import { MoneyGuard } from '../src/platform/money-guard/index.js';
import { ProjectStageMoveError } from '../src/platform/project-stages/project-stage-move.error.js';
import { ProjectStages } from '../src/platform/project-stages/project-stages.js';
import {
  EVIDENCE,
  ACTOR,
  TENANT,
  rejectsWith,
  useStageDatabase,
} from './support/project-stages-harness.js';

// The one writer of a project stage: its moves, the opening, the early-works mark and the audit.

const db = useStageDatabase();

describe('ProjectStages', () => {
  it('moves a project one stage at a time and records each move', async () => {
    const project = await db.newProject();

    await expect(db.advance(project, 'design')).resolves.toBe(true);
    await expect(db.advance(project, 'tender')).resolves.toBe(true);

    await expect(db.stageOf(project)).resolves.toBe('tender');
    await expect(db.historyOf(project)).resolves.toEqual([
      'appointment>design:guard_met',
      'design>tender:guard_met',
    ]);
  });

  it('does nothing when the project is already there or further', async () => {
    const project = await db.newProject();
    await db.advance(project, 'design');

    await expect(db.advance(project, 'design')).resolves.toBe(false);
    await expect(db.advance(project, 'appointment')).resolves.toBe(false);

    await expect(db.historyOf(project)).resolves.toHaveLength(1);
  });

  it('refuses to skip a stage', async () => {
    const project = await db.newProject();

    await expect(db.advance(project, 'tender')).rejects.toBeInstanceOf(ProjectStageMoveError);
    await expect(db.stageOf(project)).resolves.toBe('appointment');
  });

  it('reopens design from tender only, with a reason that holds no amount', async () => {
    const project = await db.newProject();
    await db.advance(project, 'design');
    const reopen = (reason: string) =>
      db.scoped(project, (tx) => db.stages.reopenDesign(tx, { ...db.move(project), reason }));

    await expect(reopen('Scope changed')).rejects.toMatchObject({
      code: 'STAGE_TRANSITION_BLOCKED',
      status: 422,
    });
    await db.advance(project, 'tender');
    await expect(reopen('Over budget by AED 40,000')).rejects.toMatchObject({ status: 422 });
    await reopen('Scope changed');

    await expect(db.stageOf(project)).resolves.toBe('design');
    expect((await db.historyOf(project)).at(-1)).toBe('tender>design:reopened');
  });

  it('writes an audit event with each move', async () => {
    const project = await db.newProject();
    await db.advance(project, 'design');

    const { rows } = await db.adminPool.query<{ action: string }>(
      'select action from audit_event where record_id = $1',
      [project],
    );
    expect(rows).toEqual([{ action: 'project.stage_advanced' }]);
  });

  it('lets only one of two concurrent moves from the same stage happen', async () => {
    const project = await db.newProject();

    const results = await Promise.all([
      db.advance(project, 'design'),
      db.advance(project, 'design'),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    await expect(db.historyOf(project)).resolves.toHaveLength(1);
  });
});

describe('what the history records', () => {
  it('keeps who moved it, and the evidence in the audit event', async () => {
    const project = await db.newProject();
    const record = vi.fn<AuditWriter['record']>((tx, event) => new AuditWriter().record(tx, event));
    const watched = new ProjectStages({ record }, new MoneyGuard({ warn: () => undefined }));

    await db.scoped(project, (tx) => watched.advance(tx, { ...db.move(project), to: 'design' }));
    await db.scoped(project, (tx) =>
      watched.advance(tx, { ...db.move(project), to: 'tender', actorId: null }),
    );

    const { rows } = await db.adminPool.query(
      `select changed_by, evidence_kind, evidence_id from project_stage_transitions
        where project_id = $1 order by changed_at`,
      [project],
    );
    expect(rows).toEqual([
      { changed_by: ACTOR, evidence_kind: EVIDENCE.kind, evidence_id: EVIDENCE.id },
      { changed_by: null, evidence_kind: EVIDENCE.kind, evidence_id: EVIDENCE.id },
    ]);
    expect(record.mock.calls.map(([, event]) => event)).toEqual([
      expect.objectContaining({
        actorType: 'user',
        actorId: ACTOR,
        before: { stage: 'appointment' },
        after: { stage: 'design', evidence: EVIDENCE },
      }),
      expect.objectContaining({ actorType: 'system', actorId: null }),
    ]);
  });

  it.each([
    ['blank', '   '],
    ['over-long', 'x'.repeat(501)],
  ])('answers 400 for a %s reason', async (_label, reason) => {
    const project = await db.newProject();
    await db.advance(project, 'design');
    await db.advance(project, 'tender');

    await expect(
      db.scoped(project, (tx) => db.stages.reopenDesign(tx, { ...db.move(project), reason })),
    ).rejects.toBeInstanceOf(RequestValidationError);
    await expect(db.stageOf(project)).resolves.toBe('tender');
  });
});

describe('the opening move', () => {
  const open = (project: string, to: ProjectStage, reason = 'Joined during the works') =>
    db.scoped(project, (tx) => db.stages.open(tx, { ...db.move(project), to, reason }));

  it('takes a project that joins late straight to its stage', async () => {
    const project = await db.newProject();

    await open(project, 'construction');

    await expect(db.stageOf(project)).resolves.toBe('construction');
    await expect(db.historyOf(project)).resolves.toEqual(['appointment>construction:opening']);
  });

  it('happens once, and never after another move', async () => {
    const opened = await db.newProject();
    await open(opened, 'design');
    const moved = await db.newProject();
    await db.advance(moved, 'design');
    await db.advance(moved, 'tender');

    await expect(open(opened, 'construction')).rejects.toBeInstanceOf(ProjectStageMoveError);
    await expect(open(moved, 'construction')).rejects.toBeInstanceOf(ProjectStageMoveError);
    await db.withClient(async (client) => {
      await expect(
        client.query(
          `insert into project_stage_transitions
             (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
              evidence_id)
           values ($1, $2, 'appointment', 'construction', 'opening', 'Again', 'participant', $3)`,
          [TENANT, opened, EVIDENCE.id],
        ),
      ).rejects.toEqual(rejectsWith('project_stage_transitions_from_current'));
    });
  });

  it('does not open to the stage the project starts at, or without a reason', async () => {
    const project = await db.newProject();

    await expect(open(project, 'appointment')).rejects.toBeInstanceOf(ProjectStageMoveError);
    await expect(open(project, 'construction', ' ')).rejects.toBeInstanceOf(RequestValidationError);
    await expect(db.historyOf(project)).resolves.toEqual([]);
  });
});

describe('the early-works mark', () => {
  const mark = (project: string) =>
    db.scoped(project, (tx) =>
      db.stages.markEarlyWorks(tx, { ...db.move(project), actorId: ACTOR }),
    );

  it('is kept once, with who, when and the evidence, and is audited', async () => {
    const project = await db.newProject();
    await expect(db.stateOf(TENANT, project)).resolves.toEqual({
      stage: 'appointment',
      earlyWorks: false,
    });

    await expect(mark(project)).resolves.toBe(true);
    await expect(mark(project)).resolves.toBe(false);

    await expect(db.stateOf(TENANT, project)).resolves.toEqual({
      stage: 'appointment',
      earlyWorks: true,
    });
    const { rows } = await db.adminPool.query(
      `select marked_by, evidence_kind, evidence_id, marked_at is not null as dated
         from project_early_works where project_id = $1`,
      [project],
    );
    expect(rows).toEqual([
      { marked_by: ACTOR, evidence_kind: EVIDENCE.kind, evidence_id: EVIDENCE.id, dated: true },
    ]);
    const { rows: events } = await db.adminPool.query(
      'select action from audit_event where record_id = $1',
      [project],
    );
    expect(events).toEqual([{ action: 'project.early_works_marked' }]);
  });

  it('cannot be changed or withdrawn, and binds the table owner', async () => {
    const project = await db.newProject();
    await mark(project);

    for (const statement of [
      'delete from project_early_works where project_id = $1',
      'update project_early_works set marked_at = now() where project_id = $1',
    ]) {
      await expect(db.adminPool.query(statement, [project])).rejects.toEqual(
        rejectsWith('project_stage_transitions_append_only'),
      );
    }
    await expect(
      db.scoped(project, async (tx) => {
        await tx.execute(sql`delete from project_early_works`);
      }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ code: '42501' }) as unknown,
    });
    const { rows } = await db.adminPool.query(
      `select relforcerowsecurity from pg_class where relname = 'project_early_works'`,
    );
    expect(rows).toEqual([{ relforcerowsecurity: true }]);
  });
});
