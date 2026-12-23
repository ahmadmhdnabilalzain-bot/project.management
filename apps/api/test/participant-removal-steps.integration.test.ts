/**
 * A company that still has a review to do is not removed (spec 01, "Open steps must be reassigned
 * first"): the preview counts the steps and the removal is refused, leaving everything as it was.
 */
import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ParticipantRemovalService } from '../src/modules/tenancy/services/participant-removal.service.js';
import { ParticipantRepository } from '../src/modules/tenancy/repositories/participant.repository.js';
import { ParticipantService } from '../src/modules/tenancy/services/participant.service.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { createStub } from './support/create-stub.js';
import {
  actors,
  draft,
  engine,
  fixture,
  send,
  startSubmitFixture,
} from './document-control/submittal-submit.fixture.js';
import { IDS } from './grants/grants-fixture.js';

let removals: ParticipantRemovalService;
let submittalId: string;

const host: Principal = {
  userId: IDS.user,
  tenantId: IDS.tenantA,
  orgId: IDS.client,
  partyType: 'developer',
  partyTypeId: 'developer',
  assignments: [],
};
const caller = { principal: host, projectId: IDS.projectA1 };
const admin = <Row extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => fixture.postgres.adminPool.query<Row>(text, values);

const participantOf = async (org: string): Promise<string> => {
  const { rows } = await admin<{ id: string }>(
    `select id from participants where organisation_id = $1 and project_id = $2`,
    [org, IDS.projectA1],
  );
  return rows[0]?.id ?? '';
};

const asHost = <T>(work: Parameters<typeof fixture.asParty<T>>[1]) =>
  fixture.asParty(IDS.client, work);

beforeAll(async () => {
  await startSubmitFixture();
  await admin(`insert into users (id, tenant_id, display_name) values ($1, $2, 'Host')`, [
    IDS.user,
    IDS.tenantA,
  ]);
  // The developer hosts; the mark is set when a participation is made.
  await admin(
    `delete from project_member_roles where project_member_id in
       (select m.id from project_members m join participants p on p.id = m.participant_id
         where p.organisation_id = $1)`,
    [IDS.client],
  );
  await admin(
    `delete from project_members where participant_id in
       (select id from participants where organisation_id = $1)`,
    [IDS.client],
  );
  await admin(`delete from participants where organisation_id = $1`, [IDS.client]);
  await admin(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status, is_host)
     values ($1, $2, $3, 'developer', 'active', true)`,
    [IDS.tenantA, IDS.projectA1, IDS.client],
  );
  removals = new ParticipantRemovalService(
    new ParticipantService(
      fixture.database,
      new ParticipantRepository(),
      createStub({}),
      createStub({}),
      createStub({}),
      createStub({}),
    ),
    fixture.grants,
    new AuditWriter(),
  );
  ({ submittalId } = await draft());
  await send(submittalId);
});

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
  it('is not removed: a contractor in contractorCheck, whoever would take its records', async () => {
    await refusesWhileOpen(IDS.contractor, IDS.client);
    const { rows } = await admin(
      `select org_id from record_party_grant where record_id = $1 and grant_role = 'originator'`,
      [submittalId],
    );
    expect(rows).toEqual([{ org_id: IDS.contractor }]);
  });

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
