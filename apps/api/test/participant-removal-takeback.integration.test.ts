/**
 * A company that leaves while its own submittal is still in its internal check: nobody else was
 * given it and nobody else could decide it, so the removal takes it back to draft and hands it over.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { fixture } from './document-control/submittal-submit.fixture.js';
import { IDS } from './grants/grants-fixture.js';
import {
  admin,
  asHost,
  caller,
  participantOf,
  removals,
  startRemovalOfStepHolder,
  submittalId,
} from './support/removal-steps.js';
import { grantLockWhenAuditing } from './support/lock-order.js';

beforeAll(startRemovalOfStepHolder);

afterAll(async () => {
  await fixture.stop();
});

const request = { reason: 'Left.', handOverTo: IDS.client };

/** What the database holds afterwards, read past row security. */
async function expectTakenBackAndHandedOver(): Promise<void> {
  const revision = await admin(
    `select state, workflow_instance_id, submitted_at from submittal_revisions where submittal_id = $1`,
    [submittalId],
  );
  expect(revision.rows).toEqual([
    { state: 'draft', workflow_instance_id: null, submitted_at: null },
  ]);
  const chain = await admin(
    `select (select count(*)::int from grt_workflow_step where status = 'open') as steps,
            (select count(*)::int from work_item where status = 'open') as items,
            (select status from grt_workflow_instance) as instance`,
  );
  expect(chain.rows).toEqual([{ steps: 0, items: 0, instance: 'closed' }]);
  const originators = await admin(
    `select org_id from record_party_grant where record_id = $1 and grant_role = 'originator'`,
    [submittalId],
  );
  expect(originators.rows).toEqual([{ org_id: IDS.client }]);
  const left = await admin(`select 1 from record_party_grant where org_id = $1`, [IDS.contractor]);
  expect(left.rows).toEqual([]);
  const audited = await admin(
    `select actor_id from audit_event where action = 'submittal.recall_on_removal'`,
  );
  expect(audited.rows).toEqual([{ actor_id: IDS.user }]);
}

describe("a submittal in the leaving company's own internal check", () => {
  it('is listed in the preview and is no blocker', async () => {
    const participantId = await participantOf(IDS.contractor);

    const preview = await asHost((tx) => removals.preview(tx, caller, participantId));

    expect(preview.takeBack).toEqual([
      { recordType: 'submittal', recordId: submittalId, reference: expect.any(String) as string },
    ]);
    expect(preview.openSteps).toBe(0);
    expect(preview.blockers).toEqual([]);
  });

  it('stays in review when the removal is refused', async () => {
    const participantId = await participantOf(IDS.contractor);

    await expect(
      asHost((tx) =>
        removals.remove(tx, caller, participantId, { ...request, handOverTo: IDS.consultant }),
      ),
    ).rejects.toMatchObject({ code: 'REFERENCE_INVALID', status: 422 });

    const { rows } = await admin(`select state from submittal_revisions`);
    expect(rows).toEqual([{ state: 'in_review' }]);
  });

  it('leaves the host scope as it was', async () => {
    const participantId = await participantOf(IDS.contractor);
    const rollBack = new Error('roll back');

    await expect(
      asHost(async (tx) => {
        await removals.remove(tx, caller, participantId, request);
        const { rows } = await tx.execute(sql`
          select current_setting('app.party_org_id', true) as org,
                 current_setting('app.system_writer', true) as writer`);
        expect(rows).toEqual([{ org: IDS.client, writer: '' }]);
        throw rollBack;
      }),
    ).rejects.toBe(rollBack);
  });

  it('takes the grant lock before its first audit entry, as every grant does', async () => {
    const participantId = await participantOf(IDS.contractor);
    const rollBack = new Error('roll back');

    const mode = await grantLockWhenAuditing(
      fixture.postgres.adminPool,
      { tenantId: IDS.tenantA, projectId: IDS.projectA1 },
      () =>
        expect(
          asHost(async (tx) => {
            await removals.remove(tx, caller, participantId, request);
            throw rollBack;
          }),
        ).rejects.toBe(rollBack),
    );

    expect(mode).toBe('ExclusiveLock');
  });

  // Last: it commits. The host suspended the contractor first, so the contractor itself can no
  // longer recall anything.
  it('goes back to draft and to the receiver, also when the company is already suspended', async () => {
    const participantId = await participantOf(IDS.contractor);
    await admin(`update participants set status = 'suspended' where id = $1`, [participantId]);

    const result = await asHost((tx) => removals.remove(tx, caller, participantId, request));

    expect(result.takenBack.map((each) => each.recordId)).toEqual([submittalId]);
    await expectTakenBackAndHandedOver();
  });
});
