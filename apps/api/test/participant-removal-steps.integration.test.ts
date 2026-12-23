/**
 * A company that still has a review to do is not removed (spec 01, "Open steps must be reassigned
 * first"): the preview counts the steps and the removal is refused, leaving everything as it was.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actors, engine, fixture } from './document-control/submittal-submit.fixture.js';
import { IDS } from './grants/grants-fixture.js';
import {
  admin,
  asHost,
  caller,
  participantOf,
  removals,
  startRemovalOfStepHolder,
} from './support/removal-steps.js';

beforeAll(startRemovalOfStepHolder);

afterAll(async () => {
  await fixture.stop();
});

async function refusesWhileOpen(org: string, handOverTo?: string): Promise<void> {
  const participantId = await participantOf(org);
  const preview = await asHost((tx) => removals.preview(tx, caller, participantId));
  expect(preview.openSteps).toBe(1);
  expect(preview.blockers).toContain('OPEN_STEPS');

  await expect(
    asHost((tx) =>
      removals.remove(tx, caller, participantId, {
        reason: 'Left.',
        ...(handOverTo === undefined ? {} : { handOverTo }),
      }),
    ),
  ).rejects.toMatchObject({ code: 'OPEN_STEPS', status: 422 });

  const { rows } = await admin(`select status from participants where id = $1`, [participantId]);
  expect(rows).toEqual([{ status: 'active' }]);
}

describe('what the host is told before it removes', () => {
  it('names what the receiver will not be able to do with submittals', async () => {
    const participantId = await participantOf(IDS.contractor);

    const preview = await asHost((tx) => removals.preview(tx, caller, participantId));

    expect(preview.notices.map((each) => each.code)).toEqual([
      'EVERYTHING_MOVES',
      'SUBMITTALS_READ_ONLY',
    ]);
  });
});

describe('work that would still point at the company', () => {
  it('warns that a submitted record names it for a later step, and counts its open blockers', async () => {
    const participantId = await participantOf(IDS.consultant);
    // Two blockers it is to clear, one of them cancelled. The place is not looked at here.
    const client = await fixture.postgres.adminPool.connect();
    try {
      await client.query('set session_replication_role = replica');
      await client.query(
        `insert into blockers (tenant_id, project_id, ref, owner_org_id, blocked_org_id,
           blocking_org_id, reason_category, cause_class, impact_level, needed_by, title_en,
           wbs_node_id, source_kind, status, created_by, updated_by)
         select $1, $2, ref, $3, $3, $4, 'material', 'consultant', 'low', '2030-01-01', 'x',
                gen_random_uuid(), 'manual', status, $5, $5
           from (values ('BLK-1', 'open'), ('BLK-2', 'cancelled')) as each(ref, status)`,
        [IDS.tenantA, IDS.projectA1, IDS.contractor, IDS.consultant, IDS.user],
      );
    } finally {
      await client.query('set session_replication_role = origin');
      client.release();
    }

    const preview = await asHost((tx) => removals.preview(tx, caller, participantId));

    expect(preview.openSteps).toBe(0);
    expect(preview.notices).toEqual([
      {
        code: 'NAMED_AS_LATER_REVIEWER',
        message: expect.stringContaining('1 submitted record(s)') as string,
      },
      { code: 'OPEN_BLOCKERS', message: expect.stringContaining('1 open blocker(s)') as string },
    ]);
  });
});

describe('a company with an open review step', () => {
  it('is not removed: a consultant that is reviewing', async () => {
    const { rows } = await admin<{ id: string; instance_id: string; row_version: string }>(
      `select id, instance_id, row_version from grt_workflow_step where status = 'open'`,
    );
    const [step] = rows;
    const { participantId, organisationId } = actors.checker;
    const scope = {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      partyOrgId: organisationId,
      participantId,
    };
    await fixture.database.withScope(scope, (tx) =>
      engine.decide(tx, {
        actor: actors.checker,
        instanceId: step?.instance_id ?? '',
        stepId: step?.id ?? '',
        outcome: 'approved',
        expectedStepRowVersion: Number(step?.row_version),
      }),
    );

    await refusesWhileOpen(IDS.consultant);
  });
});
