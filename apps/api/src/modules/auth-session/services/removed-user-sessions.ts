import { sidHashPrefix } from '../domain/ids.js';
import type { AuthAuditService } from './auth-audit.service.js';
import { SessionRevokedError } from './auth-errors.js';
import type { CallerContext } from './auth-flow.service.js';
import type { ActiveSession } from './session-access.service.js';
import type { SessionService } from './session.service.js';

/** A removed user keeps no session: the request that finds out ends it, and the next learns why. */
export class RemovedUserSessions {
  constructor(
    private readonly sessions: Pick<SessionService, 'revoke'>,
    private readonly audit: Pick<AuthAuditService, 'record'>,
  ) {}

  async end(session: ActiveSession, tenantId: string, caller: CallerContext): Promise<never> {
    await this.sessions.revoke(session.hash, session.record, 'user_disabled');
    await this.audit.record({
      name: 'auth.session.revoked',
      sidHash: sidHashPrefix(session.hash),
      identityId: session.record.identityId,
      tenantId,
      userId: session.record.userId,
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { reason: 'user_disabled' },
    });
    throw new SessionRevokedError('user_disabled');
  }
}
