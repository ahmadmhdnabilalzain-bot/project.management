import type { SessionResponse } from '@pm/contracts';
import type { SessionRecord } from '../domain/session-record.js';
import {
  NotSignedInError,
  RecentSignInRequiredError,
  SessionExpiredError,
  SessionRevokedError,
} from './auth-errors.js';
import type { AuthAuditService } from './auth-audit.service.js';
import type { CallerContext } from './auth-flow.service.js';
import type { SessionService } from './session.service.js';

export interface ActiveSession {
  readonly hash: string;
  readonly record: SessionRecord;
}

/** What the session cookie means for one request: the single place cookie state becomes an outcome. */
export class SessionAccessService {
  constructor(
    private readonly sessions: SessionService,
    private readonly audit: AuthAuditService,
    private readonly stepUpMaxAgeSeconds: number,
    private readonly idleSeconds: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** For `GET /session`: no cookie, or an unknown one, is `authenticated:false`; an ended one is a 401 with the reason. */
  async describe(sessionId: string | undefined, caller: CallerContext): Promise<SessionResponse> {
    if (sessionId === undefined || sessionId === '') {
      return { authenticated: false };
    }
    const resolved = await this.sessions.resolve(sessionId);
    switch (resolved.kind) {
      case 'none':
        return { authenticated: false };
      case 'revoked':
        throw new SessionRevokedError(resolved.reason);
      case 'expired':
        await this.recordExpiry(resolved.limit, resolved.record, caller);
        throw new SessionExpiredError(resolved.limit);
      case 'active': {
        const { record } = resolved;
        return {
          authenticated: true,
          user: {
            identityId: record.identityId,
            activeTenantId: record.activeTenantId,
            userId: record.userId,
          },
          idleExpiresAt: new Date(
            Math.min(record.absoluteExpiresAt, record.lastSeenAt + this.idleSeconds * 1000),
          ).toISOString(),
          absoluteExpiresAt: new Date(record.absoluteExpiresAt).toISOString(),
          acr: record.acr,
          authTime: new Date(record.authTime).toISOString(),
        };
      }
    }
  }

  /** For routes that need a signed-in caller: an active session, or the matching 401. */
  async requireActive(
    sessionId: string | undefined,
    caller: CallerContext,
  ): Promise<ActiveSession> {
    if (sessionId === undefined || sessionId === '') {
      throw new NotSignedInError();
    }
    const resolved = await this.sessions.resolve(sessionId);
    switch (resolved.kind) {
      case 'none':
        throw new NotSignedInError();
      case 'revoked':
        throw new SessionRevokedError(resolved.reason);
      case 'expired':
        await this.recordExpiry(resolved.limit, resolved.record, caller);
        throw new SessionExpiredError(resolved.limit);
      case 'active':
        return { hash: resolved.hash, record: resolved.record };
    }
  }

  /** Sensitive actions need a sign-in no older than the configured age (ADR-0011 D12). */
  requireRecentSignIn(session: ActiveSession): void {
    if (this.now() - session.record.authTime > this.stepUpMaxAgeSeconds * 1000) {
      throw new RecentSignInRequiredError(this.stepUpMaxAgeSeconds);
    }
  }

  private async recordExpiry(
    limit: 'idle' | 'absolute',
    record: SessionRecord,
    caller: CallerContext,
  ): Promise<void> {
    await this.audit.record({
      name: 'auth.session.expired',
      iss: record.iss,
      sub: record.sub,
      identityId: record.identityId,
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { kind: limit },
    });
  }
}
