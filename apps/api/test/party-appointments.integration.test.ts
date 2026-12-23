import { Outbox } from '../src/platform/events/outbox.js';
import { realProjectStages } from './support/project-stages.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrganisationRepository } from '../src/modules/tenancy/repositories/organisation.repository.js';
import { ParticipantRepository } from '../src/modules/tenancy/repositories/participant.repository.js';
import { ProjectMemberRepository } from '../src/modules/tenancy/repositories/project-member.repository.js';
import { UserRepository } from '../src/modules/tenancy/repositories/user.repository.js';
import { OrganisationService } from '../src/modules/tenancy/services/organisation.service.js';
import { ParticipantService } from '../src/modules/tenancy/services/participant.service.js';
import { ProjectMemberService } from '../src/modules/tenancy/services/project-member.service.js';
import {
  A,
  startTenancyDatabase,
  type TenancyDatabase,
  TENANT_A,
} from './support/tenancy-database.js';
import { createFakeLogger } from './support/tenancy-fakes.js';

/** Party appointments through the real services and database (spec 01 R-22, R-62). */

let fixture: TenancyDatabase;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
});

afterAll(async () => {
  await fixture.stop();
});

describe('party appointments against the real database', () => {
  const logger = createFakeLogger().logger;
  const organisationRepository = new OrganisationRepository();
  const participantRepository = new ParticipantRepository();
  const contextA = { tenantId: TENANT_A, actorUserId: A.user };

  const organisationsService = () =>
    new OrganisationService(fixture.database, organisationRepository, logger);
  const participantsService = () =>
    new ParticipantService(
      fixture.database,
      participantRepository,
      organisationRepository,
      realProjectStages(),
      new Outbox(),
      logger,
    );
  const membersService = () =>
    new ProjectMemberService(
      fixture.database,
      new ProjectMemberRepository(),
      participantRepository,
      new UserRepository(),
      logger,
    );

  it('R-62: a record-only party cannot be given a login, in the service and in the database', async () => {
    const authority = await organisationsService().create(contextA, {
      legalNameEn: 'Civil Defence',
      partyTypes: ['authority'],
    });
    const participant = await participantsService().invite(contextA, {
      projectId: A.project,
      organisationId: authority.id,
      partyType: 'authority',
      authorityKind: 'civil_defence',
    });
    expect(participant).toMatchObject({
      partyClass: 'authority',
      tier: 'verification',
      accessMode: 'record_only',
      authorityKind: 'civil_defence',
    });
    await expect(
      participantsService().invite(contextA, {
        projectId: A.project,
        organisationId: authority.id,
        partyType: 'authority',
        accessMode: 'user',
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      membersService().addMember(contextA, { participantId: participant.id, userId: A.otherUser }),
    ).rejects.toMatchObject({ rule: 'RECORD_ONLY_PARTICIPANT', status: 422 });
    // The composite key is the backstop when a seat is written without the service.
    await expect(
      fixture.adminPool.query(
        `insert into project_members (tenant_id, project_id, user_id, participant_id) values ($1, $2, $3, $4)`,
        [TENANT_A, A.project, A.otherUser, participant.id],
      ),
    ).rejects.toThrow('project_members_participant_user_mode_fk');
  });

  it('R-22: one organisation holds several appointments, never the same one twice', async () => {
    const firm = await organisationsService().create(contextA, {
      legalNameEn: 'Design Firm',
      partyTypes: ['design_subconsultant'],
    });
    const appoint = (specialism: 'structural' | 'facade') =>
      participantsService().invite(contextA, {
        projectId: A.project,
        organisationId: firm.id,
        partyType: 'design_subconsultant',
        specialism,
      });

    await appoint('structural');
    await appoint('facade');
    await expect(appoint('structural')).rejects.toMatchObject({ rule: 'DUPLICATE' });
  });
});
