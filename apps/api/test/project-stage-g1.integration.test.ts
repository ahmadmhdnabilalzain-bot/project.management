import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrganisationRepository } from '../src/modules/tenancy/repositories/organisation.repository.js';
import { ParticipantRepository } from '../src/modules/tenancy/repositories/participant.repository.js';
import { OrganisationService } from '../src/modules/tenancy/services/organisation.service.js';
import { ParticipantService } from '../src/modules/tenancy/services/participant.service.js';
import { realProjectStages } from './support/project-stages.js';
import {
  A,
  startTenancyDatabase,
  type TenancyDatabase,
  TENANT_A,
} from './support/tenancy-database.js';
import { createFakeLogger } from './support/tenancy-fakes.js';

/** Guard G1 (tender design 2.1): the first active lead consultant opens the design stage. */

let fixture: TenancyDatabase;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
});

afterAll(async () => {
  await fixture.stop();
});

const logger = createFakeLogger().logger;
const organisationRepository = new OrganisationRepository();
const context = { tenantId: TENANT_A, actorUserId: A.user };

const participantsService = () =>
  new ParticipantService(
    fixture.database,
    new ParticipantRepository(),
    organisationRepository,
    realProjectStages(),
    logger,
  );

async function invite(partyType: 'lead_consultant' | 'main_contractor') {
  const organisation = await new OrganisationService(
    fixture.database,
    organisationRepository,
    logger,
  ).create(context, { legalNameEn: `Firm ${partyType}`, partyTypes: [partyType] });
  return participantsService().invite(context, {
    projectId: A.project,
    organisationId: organisation.id,
    partyType,
  });
}

async function stageAndHistory() {
  const project = await fixture.adminPool.query<{ stage: string }>(
    'select stage from projects where id = $1',
    [A.project],
  );
  const history = await fixture.adminPool.query(
    `select from_stage, to_stage, evidence_kind, evidence_id, changed_by
       from project_stage_transitions where project_id = $1`,
    [A.project],
  );
  return { stage: project.rows[0]?.stage, history: history.rows };
}

describe('guard G1', () => {
  it('moves to design when a lead consultant becomes active, once, and not before', async () => {
    const contractor = await invite('main_contractor');
    await participantsService().accept(context, contractor.id);
    const consultant = await invite('lead_consultant');
    expect(await stageAndHistory()).toEqual({ stage: 'appointment', history: [] });

    await participantsService().accept(context, consultant.id);
    const moved = {
      stage: 'design',
      history: [
        {
          from_stage: 'appointment',
          to_stage: 'design',
          evidence_kind: 'participant',
          evidence_id: consultant.id,
          changed_by: A.user,
        },
      ],
    };
    expect(await stageAndHistory()).toEqual(moved);

    // Leaving and arriving again neither moves the project back nor records a second move.
    await participantsService().remove(context, consultant.id);
    const second = await invite('lead_consultant');
    await participantsService().accept(context, second.id);
    expect(await stageAndHistory()).toEqual(moved);
  });
});
