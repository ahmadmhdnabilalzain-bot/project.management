import { Outbox } from '../../src/platform/events/outbox.js';
import { realProjectStages } from './project-stages.js';
import { OrganisationRepository } from '../../src/modules/tenancy/repositories/organisation.repository.js';
import { ParticipantRepository } from '../../src/modules/tenancy/repositories/participant.repository.js';
import { ProjectMemberRepository } from '../../src/modules/tenancy/repositories/project-member.repository.js';
import { UserRepository } from '../../src/modules/tenancy/repositories/user.repository.js';
import { OrganisationService } from '../../src/modules/tenancy/services/organisation.service.js';
import { ParticipantService } from '../../src/modules/tenancy/services/participant.service.js';
import { ProjectMemberService } from '../../src/modules/tenancy/services/project-member.service.js';
import type { Database } from '../../src/platform/database/database.js';
import { A, TENANT_A } from './tenancy-database.js';
import { createFakeLogger } from './tenancy-fakes.js';
import { createUserService } from './user-linking.js';

export const logger = createFakeLogger().logger;
export const contextA = { tenantId: TENANT_A, actorUserId: A.user };
export const organisationRepository = new OrganisationRepository();
export const userRepository = new UserRepository();
export const participantRepository = new ParticipantRepository();
export const memberRepository = new ProjectMemberRepository();

export const organisationsOn = (db: Database, repository = organisationRepository) =>
  new OrganisationService(db, repository, logger);
export const usersOn = (db: Database) =>
  createUserService(db, logger, { users: userRepository, organisations: organisationRepository });
export const participantsOn = (db: Database, repository = participantRepository) =>
  new ParticipantService(
    db,
    repository,
    organisationRepository,
    realProjectStages(),
    new Outbox(),
    logger,
  );
export const membersOn = (db: Database) =>
  new ProjectMemberService(db, memberRepository, participantRepository, userRepository, logger);

let counter = 0;
export const unique = (label: string) => `${label} ${String(++counter)}`;

/** A fresh organisation, user (with membership) and an active participant on tenant A's project. */
export async function activeParticipantOn(serial: Database) {
  const organisation = await organisationsOn(serial).create(contextA, {
    legalNameEn: unique('Org'),
    partyTypes: ['main_contractor', 'lead_consultant'],
  });
  const user = await usersOn(serial).createUser(contextA, { displayName: unique('User') });
  await usersOn(serial).addMembership(contextA, {
    userId: user.id,
    organisationId: organisation.id,
  });
  const invited = await participantsOn(serial).invite(contextA, {
    projectId: A.project,
    organisationId: organisation.id,
    partyType: 'main_contractor',
  });
  const participant = await participantsOn(serial).accept(contextA, invited.id);
  return { organisation, user, participant };
}

/** Why the losing request failed. */
export function reasonOf(outcomes: readonly PromiseSettledResult<unknown>[]): unknown {
  const lost = outcomes.find(
    (outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected',
  );
  return lost?.reason;
}
