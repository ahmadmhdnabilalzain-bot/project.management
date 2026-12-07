import { createStub } from './create-stub.js';
import { createFakeDatabase, createFakeLogger } from './tenancy-fakes.js';
import type { OrganisationRepository } from '../../src/modules/tenancy/repositories/organisation.repository.js';
import type { UserInvitationRepository } from '../../src/modules/tenancy/repositories/user-invitation.repository.js';
import type { UserRepository } from '../../src/modules/tenancy/repositories/user.repository.js';
import { InvitationTokens } from '../../src/modules/tenancy/services/invitation-tokens.js';
import { UserService } from '../../src/modules/tenancy/services/user.service.js';

export function setup(
  users: Parameters<typeof createStub<UserRepository>>[0],
  organisations: Parameters<typeof createStub<OrganisationRepository>>[0] = {},
  invitations: Parameters<typeof createStub<UserInvitationRepository>>[0] = {},
) {
  const { database, tenants } = createFakeDatabase();
  const { logger, info } = createFakeLogger();
  const tokens = new InvitationTokens();
  const service = new UserService(
    database,
    createStub<UserRepository>(users),
    createStub<OrganisationRepository>(organisations),
    createStub<UserInvitationRepository>(invitations),
    tokens,
    logger,
  );
  return { service, info, tokens, tenants };
}

export const IDENTITY = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
export const HTTP_UNPROCESSABLE = 422;
export const HTTP_BAD_REQUEST = 400;
