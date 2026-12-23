import { createVerifiedSignIn } from '../../src/platform/auth/verified-sign-in.js';
import { A, type TenancyDatabase, TENANT_A } from './tenancy-database.js';
import { createFakeLogger } from './tenancy-fakes.js';
import { createUserService } from './user-linking.js';

export const contextA = { tenantId: TENANT_A, actorUserId: A.user };
export const ISSUER = 'https://idp.example.test/realms/pm';
/** What every refusal answers. */
export const UNIFORM_REFUSAL = {
  rule: 'INVITATION_INVALID',
  status: 422,
  message: 'The invitation is invalid, expired or already used.',
};

export function signInAs(subject: string, verifiedAddress: string | null) {
  return createVerifiedSignIn({ issuer: ISSUER, subject, verifiedAddress });
}

/** Invited people of one test file: an identity is global, so no two share a subject. */
export function invitationScenarios(fixture: () => TenancyDatabase, prefix: string) {
  let people = 0;
  const service = (repositories?: Parameters<typeof createUserService>[2]) =>
    createUserService(fixture().concurrentDatabase, createFakeLogger().logger, repositories);
  return {
    service,
    invite: async () => {
      people += 1;
      const subject = `${prefix}-${String(people)}`;
      const address = `${subject}@example.test`;
      const user = await service().createUser(contextA, { displayName: 'Invitee' });
      const issue = () =>
        service().inviteUser(contextA, user.id, { organisationId: A.organisation, address });
      const { token } = await issue();
      return { user, subject, address, token, issue, signIn: signInAs(subject, address) };
    },
    rows: async (statement: string, values: readonly unknown[] = []) => {
      return (await fixture().adminPool.query(statement, [...values])).rows as Record<
        string,
        unknown
      >[];
    },
  };
}
