import type { User } from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { ActorContext } from '../../src/modules/tenancy/domain/actor-context.js';
import { OrganisationRepository } from '../../src/modules/tenancy/repositories/organisation.repository.js';
import { UserInvitationRepository } from '../../src/modules/tenancy/repositories/user-invitation.repository.js';
import { UserRepository } from '../../src/modules/tenancy/repositories/user.repository.js';
import { InvitationJournal } from '../../src/modules/tenancy/services/invitation-journal.js';
import { InvitationTokens } from '../../src/modules/tenancy/services/invitation-tokens.js';
import { UserService } from '../../src/modules/tenancy/services/user.service.js';
import { CompanyRoleRepository } from '../../src/modules/tenancy/repositories/company-role.repository.js';
import { StaffRoleRemoval } from '../../src/modules/tenancy/services/staff-role-removal.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { createVerifiedSignIn } from '../../src/platform/auth/verified-sign-in.js';
import { DevelopmentKeyPort } from '../../src/platform/crypto/development-key-port.js';
import { DrizzlePersonDataKeyStore } from '../../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../../src/platform/crypto/person-data-keys.js';
import type { Database } from '../../src/platform/database/database.js';

const TEST_ROOT_KEY_BYTES = 32;
const TEST_ROOT_KEY_FILL = 9;

/** One root for every test service, so a key made by one is opened by the next. */
export function testPersonKeys(logger: PinoLogger): PersonDataKeys {
  const rootKey = Buffer.alloc(TEST_ROOT_KEY_BYTES, TEST_ROOT_KEY_FILL);
  return new PersonDataKeys(
    new DevelopmentKeyPort(rootKey),
    new DrizzlePersonDataKeyStore(),
    logger,
  );
}

/** A `UserService` over the real repositories, for integration tests. */
export function createUserService(
  database: Database,
  logger: PinoLogger,
  repositories: {
    readonly users?: UserRepository;
    readonly organisations?: OrganisationRepository;
    readonly invitations?: UserInvitationRepository;
  } = {},
): UserService {
  return new UserService(
    database,
    repositories.users ?? new UserRepository(),
    repositories.organisations ?? new OrganisationRepository(),
    repositories.invitations ?? new UserInvitationRepository(),
    new InvitationTokens(),
    testPersonKeys(logger),
    new InvitationJournal(database, new AuditWriter(), logger),
    new StaffRoleRemoval(new CompanyRoleRepository(), new AuditWriter()),
    logger,
  );
}

/**
 * The real linking flow: create a user, invite it for an organisation, and have the holder of
 * the address redeem the invitation with a verified sign-in. `subject` names the person at the
 * identity provider: the same subject is the same identity. Returns the linked user.
 */
export async function createLinkedUser(
  service: UserService,
  context: ActorContext,
  fields: {
    readonly displayName: string;
    readonly subject: string;
    readonly organisationId: string;
  },
): Promise<User> {
  const user = await service.createUser(context, { displayName: fields.displayName });
  const address = `${fields.subject}@example.test`;
  const { token } = await service.inviteUser(context, user.id, {
    organisationId: fields.organisationId,
    address,
  });
  return service.acceptInvitation(
    createVerifiedSignIn({
      issuer: 'https://idp.example.test/realms/pm',
      subject: fields.subject,
      verifiedAddress: address,
    }),
    token,
  );
}
