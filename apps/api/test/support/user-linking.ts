import type { User } from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { ActorContext } from '../../src/modules/tenancy/domain/actor-context.js';
import { OrganisationRepository } from '../../src/modules/tenancy/repositories/organisation.repository.js';
import { UserInvitationRepository } from '../../src/modules/tenancy/repositories/user-invitation.repository.js';
import { UserRepository } from '../../src/modules/tenancy/repositories/user.repository.js';
import { InvitationTokens } from '../../src/modules/tenancy/services/invitation-tokens.js';
import { UserService } from '../../src/modules/tenancy/services/user.service.js';
import { createVerifiedPrincipal } from '../../src/platform/auth/verified-principal.js';
import type { Database } from '../../src/platform/database/database.js';

/** A `UserService` over the real repositories, for integration tests. */
export function createUserService(
  database: Database,
  logger: PinoLogger,
  repositories: {
    readonly users?: UserRepository;
    readonly organisations?: OrganisationRepository;
  } = {},
): UserService {
  return new UserService(
    database,
    repositories.users ?? new UserRepository(),
    repositories.organisations ?? new OrganisationRepository(),
    new UserInvitationRepository(),
    new InvitationTokens(),
    logger,
  );
}

/**
 * The real linking flow: create a user, invite it, and have the identity's
 * holder redeem the invitation with a verified subject. Returns the linked user.
 */
export async function createLinkedUser(
  service: UserService,
  context: ActorContext,
  displayName: string,
  identityId: string,
): Promise<User> {
  const user = await service.createUser(context, { displayName });
  const { token } = await service.inviteUser(context, user.id);
  return service.acceptInvitation(
    createVerifiedPrincipal({ identityId: identityId, keycloakSubject: identityId }),
    token,
  );
}
