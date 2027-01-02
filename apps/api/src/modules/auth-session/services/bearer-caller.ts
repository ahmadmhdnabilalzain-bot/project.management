import type { SessionRecord } from '../domain/session-record.js';
import type { AccessTokenVerifier } from '../ports/oidc-client.port.js';
import { AccessTokenInvalidError, SigningKeysUnavailableError } from '../ports/oidc-client.port.js';
import type { IdentityRepository } from '../repositories/identity.repository.js';
import { IdentityProviderUnavailableError, NotSignedInError } from './auth-errors.js';

/** Names the company a request acts for, when the person is in more than one. */
export const COMPANY_HEADER = 'x-pm-company';

/** What a request needs to know about who is calling, however they signed in. */
export type CallerRecord = Pick<
  SessionRecord,
  'identityId' | 'activeTenantId' | 'activeOrganisationId'
>;

type Headers = Record<string, string | string[] | undefined>;

/**
 * The bearer path of ADR-0011 D8: a token of the phone app in place of the session cookie. Only the
 * identity comes from the token; company, seat and roles are read from the database as for a
 * session. Off unless the installation names the phone's client.
 */
export class BearerCallers {
  constructor(
    private readonly deps: {
      readonly verifier: AccessTokenVerifier;
      readonly clientId: string;
      readonly identities: Pick<IdentityRepository, 'findIdentityId' | 'tenantsFor'>;
      readonly log: { warn(fields: Record<string, unknown>, message: string): void };
    },
  ) {}

  async resolve(headers: Headers, requestId: string): Promise<CallerRecord> {
    const token = /^Bearer +([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(String(headers['authorization']))?.[1];
    if (token === undefined) throw new NotSignedInError();
    const { iss, sub } = await this.verify(token, requestId);
    const identityId = await this.deps.identities.findIdentityId(iss, sub);
    if (identityId === null) throw new NotSignedInError();
    // One installation holds one tenant (L-059). Anything else is not a state to guess about.
    const tenants = await this.deps.identities.tenantsFor(identityId);
    const [tenantId] = tenants;
    if (tenantId === undefined || tenants.length > 1) {
      this.deps.log.warn({ requestId, tenants: tenants.length }, 'Bearer caller has no one tenant');
      throw new NotSignedInError();
    }
    const company = headers[COMPANY_HEADER];
    // Only a filter: a company the person is not in is never chosen (`activeOrganisation`).
    return {
      identityId,
      activeTenantId: tenantId,
      ...(typeof company === 'string' ? { activeOrganisationId: company } : {}),
    };
  }

  private async verify(token: string, requestId: string) {
    try {
      return await this.deps.verifier.verifyAccessToken(token, this.deps.clientId);
    } catch (error) {
      if (error instanceof SigningKeysUnavailableError)
        throw new IdentityProviderUnavailableError();
      if (!(error instanceof AccessTokenInvalidError)) throw error;
      this.deps.log.warn({ requestId, reason: error.reason }, 'Access token refused');
      throw new NotSignedInError();
    }
  }
}
