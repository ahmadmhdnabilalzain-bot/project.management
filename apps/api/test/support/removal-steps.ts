/**
 * A developer host and a contractor whose submittal has just been sent: the scene of the removal
 * tests about open approval steps.
 */
import type { Principal } from '@pm/policy';
import { ParticipantRemovalService } from '../../src/modules/tenancy/services/participant-removal.service.js';
import { ParticipantRepository } from '../../src/modules/tenancy/repositories/participant.repository.js';
import { ParticipantService } from '../../src/modules/tenancy/services/participant.service.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { DepartureTakeBacks } from '../../src/platform/grants/departure-take-back.js';
import { InstanceRepository } from '../../src/modules/platform/workflow/index.js';
import { submittalDeparture } from '../../src/modules/document-control/submittals/submittal-departure.js';
import { SubmittalRepository } from '../../src/modules/document-control/submittals/submittal.repository.js';
import { BlockerRepository } from '../../src/modules/blockers/blocker.repository.js';
import { createStub } from './create-stub.js';
import {
  draft,
  engine,
  fixture,
  send,
  startSubmitFixture,
  workflow,
} from '../document-control/submittal-submit.fixture.js';
import { IDS } from '../grants/grants-fixture.js';

export let removals: ParticipantRemovalService;
export let submittalId: string;

export const host: Principal = {
  userId: IDS.user,
  tenantId: IDS.tenantA,
  orgId: IDS.client,
  partyType: 'developer',
  partyTypeId: 'developer',
  assignments: [],
};
export const caller = { principal: host, projectId: IDS.projectA1 };
export const admin = <Row extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => fixture.postgres.adminPool.query<Row>(text, values);

export const participantOf = async (org: string): Promise<string> => {
  const { rows } = await admin<{ id: string }>(
    `select id from participants where organisation_id = $1 and project_id = $2`,
    [org, IDS.projectA1],
  );
  return rows[0]?.id ?? '';
};

export const asHost = <T>(work: Parameters<typeof fixture.asParty<T>>[1]) =>
  fixture.asParty(IDS.client, work);

export async function startRemovalOfStepHolder(): Promise<void> {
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
  const takeBacks = new DepartureTakeBacks();
  takeBacks.countAs('openBlockers', (tx, projectId, orgId) =>
    new BlockerRepository().countOpenOf(tx, projectId, orgId),
  );
  takeBacks.register(
    submittalDeparture({
      repository: new SubmittalRepository(),
      workflow,
      engine,
      instances: new InstanceRepository(),
      audit: new AuditWriter(),
    }),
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
    takeBacks,
  );
  ({ submittalId } = await draft());
  await send(submittalId);
}
