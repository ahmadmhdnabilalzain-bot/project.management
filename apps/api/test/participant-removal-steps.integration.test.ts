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
