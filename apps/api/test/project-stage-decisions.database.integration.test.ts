import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ACTOR,
  EVIDENCE,
  TENANT,
  rejectsWith,
  refusedByConstraint,
  useStageDatabase,
} from './support/project-stages-harness.js';

// The host mark and the opening after G1, as the database holds them (tender design 2.1).

const db = useStageDatabase();

beforeAll(async () => {
  await db.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Actor')
     on conflict do nothing`,
    [ACTOR, TENANT],
  );
});

async function appoint(
  project: string,
  partyType: string,
  { isHost = false, specialism = null as string | null } = {},
): Promise<string> {
  const organisation = randomUUID();
  await db.adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, $4)`,
    [organisation, TENANT, `Firm ${organisation}`, [partyType]],
  );
  const { rows } = await db.adminPool.query<{ id: string }>(
    `insert into participants
       (tenant_id, project_id, organisation_id, party_type, specialism, is_host, access_mode)
     values ($1, $2, $3, $4, $5, $6,
       case when $4 in ('nominated_subcontractor', 'supplier') then 'record_only' else 'user' end)
     returning id`,
    [TENANT, project, organisation, partyType, specialism, isHost],
  );
  return rows[0]?.id ?? '';
}

describe('the host mark', () => {
  it('is off unless a participant is created with it', async () => {
    const id = await appoint(await db.newProject(), 'lead_consultant');

    const { rows } = await db.adminPool.query('select is_host from participants where id = $1', [
      id,
    ]);
    expect(rows).toEqual([{ is_host: false }]);
  });

  it.each(['developer', 'pmc', 'lead_consultant', 'mep_consultant'])(
    'may be a %s',
    async (partyType) => {
      await expect(
        appoint(await db.newProject(), partyType, { isHost: true }),
      ).resolves.toBeTruthy();
    },
  );

  it.each(['main_contractor', 'cost_consultant', 'supervision_consultant', 'design_subconsultant'])(
    'is refused for a %s',
    async (partyType) => {
      await expect(appoint(await db.newProject(), partyType, { isHost: true })).rejects.toEqual(
        rejectsWith('participants_host_party_type'),
      );
    },
  );

  it('is held by one participant of a project at most', async () => {
    const project = await db.newProject();
    await appoint(project, 'developer', { isHost: true });

    await expect(appoint(project, 'lead_consultant', { isHost: true })).rejects.toEqual(
      rejectsWith('participants_project_host_unique'),
    );
  });

  it('never changes after the insert, for the application or the table owner', async () => {
    const project = await db.newProject();
    const host = await appoint(project, 'developer', { isHost: true });
    const guest = await appoint(project, 'lead_consultant');
    const flip = 'update participants set is_host = not is_host where id = $1';

    for (const id of [host, guest]) {
      await expect(db.adminPool.query(flip, [id])).rejects.toEqual(
        rejectsWith('participants_host_is_fixed'),
      );
      await expect(
        db.scoped(project, async (tx) => {
          await tx.execute(sql`update participants set is_host = not is_host where id = ${id}`);
        }),
      ).rejects.toMatchObject(refusedByConstraint('participants_host_is_fixed'));
    }
  });
});

describe('opening after G1', () => {
  const g1 = (project: string) => db.advance(project, 'design');
  const open = (project: string, to: 'tender' | 'construction' | 'design') =>
    db.scoped(project, (tx) =>
      db.stages.open(tx, { ...db.move(project), to, reason: 'Joined under way' }),
    );

  it('goes forward from design when the only move is the one G1 made', async () => {
    const project = await db.newProject();
    await g1(project);

    await open(project, 'construction');

    await expect(db.historyOf(project)).resolves.toEqual([
      'appointment>design:guard_met',
      'design>construction:opening',
    ]);
  });

  it('never stays at design and never happens twice', async () => {
    const project = await db.newProject();
    await g1(project);
    await expect(open(project, 'design')).rejects.toMatchObject({
      code: 'STAGE_TRANSITION_BLOCKED',
    });
    await open(project, 'tender');
    await db.scoped(project, (tx) =>
      db.stages.reopenDesign(tx, { ...db.move(project), reason: 'Scope changed' }),
    );

    await expect(open(project, 'construction')).rejects.toMatchObject({
      code: 'STAGE_TRANSITION_BLOCKED',
    });
  });

  it('is refused when design was reached by another guard', async () => {
    const project = await db.newProject();
    await db.scoped(project, (tx) =>
      db.stages.advance(tx, {
        ...db.move(project),
        to: 'design',
        evidence: { kind: 'contract', id: EVIDENCE.id },
      }),
    );

    await expect(open(project, 'construction')).rejects.toMatchObject({
      code: 'STAGE_TRANSITION_BLOCKED',
    });
  });

  it('is held by the database too, for a row written past the writer', async () => {
    const project = await db.newProject();
    await db.scoped(project, (tx) =>
      db.stages.advance(tx, {
        ...db.move(project),
        to: 'design',
        evidence: { kind: 'contract', id: EVIDENCE.id },
      }),
    );

    await expect(
      db.asApp(
        project,
        sql`insert into project_stage_transitions
          (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind, evidence_id)
          values (${TENANT}, ${project}, 'design', 'construction', 'opening', 'x', 'contract',
            ${EVIDENCE.id})`,
      ),
    ).rejects.toMatchObject(refusedByConstraint('project_stage_transitions_opening_first'));
  });
});
