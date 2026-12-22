import { vi } from 'vitest';
import { createStub } from './create-stub.js';
import { createFakeDatabase, createFakeLogger, organisationFixture } from './tenancy-fakes.js';
import type { OrganisationRepository } from '../../src/modules/tenancy/repositories/organisation.repository.js';
import type { UserInvitationRepository } from '../../src/modules/tenancy/repositories/user-invitation.repository.js';
import type { UserRepository } from '../../src/modules/tenancy/repositories/user.repository.js';
import { InvitationTokens } from '../../src/modules/tenancy/services/invitation-tokens.js';
import { UserService } from '../../src/modules/tenancy/services/user.service.js';
import type { PersonDataKeys } from '../../src/platform/crypto/person-data-keys.js';

const DATA_KEY_BYTES = 32;

/** A person's data key as the service uses it: an id and 32 bytes, which the service wipes. */
function fakePersonKeys() {
  const dataKey = () =>
    Promise.resolve({
      keyId: 'key-1',
      tenantId: 'tenant',
      subjectId: 'subject',
      keyMaterial: new Uint8Array(DATA_KEY_BYTES),
    });
  return createStub<PersonDataKeys>({ forSubject: vi.fn(dataKey), byKeyId: vi.fn(dataKey) });
}

export function setup(
  users: Parameters<typeof createStub<UserRepository>>[0],
  organisations: Parameters<typeof createStub<OrganisationRepository>>[0] = {},
  invitations: Parameters<typeof createStub<UserInvitationRepository>>[0] = {},
) {
  const { database, tenants } = createFakeDatabase();
  const { logger, info, warn } = createFakeLogger();
  const tokens = new InvitationTokens();
  const service = new UserService(
    database,
    createStub<UserRepository>(users),
    createStub<OrganisationRepository>({
      findByIdLocked: () => Promise.resolve(organisationFixture()),
      ...organisations,
    }),
    createStub<UserInvitationRepository>({
      revokeLive: () => Promise.resolve(),
      findLive: () =>
        Promise.resolve({ userId: 'user', organisationId: 'organisation', emailKeyId: 'key-1' }),
      identityFor: () => Promise.resolve({ identityId: IDENTITY }),
      ...invitations,
    }),
    tokens,
    fakePersonKeys(),
    logger,
  );
  return { service, info, warn, tokens, tenants };
}

export const IDENTITY = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
export const HTTP_UNPROCESSABLE = 422;
export const HTTP_BAD_REQUEST = 400;
