import {
  acrSatisfies,
  type AuthenticationLevel,
  type PrincipalRequest,
  type SessionAuthentication,
  type StepUpCheck,
  StepUpRequiredError,
} from '../../../platform/authz/index.js';
import { parseCookieHeader, SESSION_COOKIE } from '../domain/cookies.js';
import { ipHashOf, sidHashPrefix } from '../domain/ids.js';
import type { AuthAuditService } from './auth-audit.service.js';
import { NotSignedInError } from './auth-errors.js';
import type { SessionAccessService } from './session-access.service.js';

/** The `StepUpCheck` port over the server session: nothing here comes from the request but its cookie. */
export class StepUpService implements StepUpCheck {
  constructor(
    private readonly deps: {
      readonly access: SessionAccessService;
      readonly audit: AuthAuditService;
      readonly ipPepper: string;
      readonly now?: () => number;
    },
  ) {}

  async require(
    request: PrincipalRequest,
    level: AuthenticationLevel,
  ): Promise<SessionAuthentication> {
    // A bearer caller has no server session to speak for, cookie or not (ADR-0011 D8).
    const sessionId = parseCookieHeader(request.headers.cookie).get(SESSION_COOKIE);
    if (request.headers.authorization !== undefined || sessionId === undefined) {
      throw new NotSignedInError();
    }
    const caller = { ipHash: ipHashOf(request.ip, this.deps.ipPepper), requestId: request.id };
    const { hash, record } = await this.deps.access.requireActive(sessionId, caller);
    const ageMs = (this.deps.now ?? Date.now)() - record.authTime;
    if (
      record.authEventId === undefined ||
      // The event must be in the chain of the tenant acted for.
      record.activeTenantId === null ||
      record.authEventTenantId !== record.activeTenantId ||
      !acrSatisfies(record.acr, level.minAcr) ||
      ageMs > level.maxAgeSeconds * 1000
    ) {
      await this.deps.audit.record({
        name: 'auth.stepup.requested',
        sidHash: sidHashPrefix(hash),
        iss: record.iss,
        sub: record.sub,
        identityId: record.identityId,
        ...(record.activeTenantId === null ? {} : { tenantId: record.activeTenantId }),
        ...(record.userId === null ? {} : { userId: record.userId }),
        ipHash: caller.ipHash,
        requestId: caller.requestId,
        detail: { minAcr: level.minAcr, maxAge: level.maxAgeSeconds },
      });
      throw new StepUpRequiredError(level);
    }
    return {
      authTime: new Date(record.authTime),
      acr: record.acr,
      amr: record.amr ?? [],
      issuerClass: 'platform',
      sidHash: hash,
      eventId: record.authEventId,
      identity: { issuer: record.iss, subject: record.sub },
    };
  }
}
