import type { SessionResponse } from '@pm/contracts';
import { sidHashPrefix } from '../domain/ids.js';
import { activeOrganisation } from '../domain/organisation.js';
import type { SessionRecord } from '../domain/session-record.js';
import type { StoredProfile } from '../repositories/participation.repository.js';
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

export interface ProfileReader {
  /** `null` once the user row is gone. */
  find(tenantId: string, userId: string): Promise<StoredProfile | null>;
}

/** What the session cookie means for one request: the single place cookie state becomes an outcome. */
export class SessionAccessService {
  constructor(
    private readonly sessions: SessionService,
    private readonly audit: AuthAuditService,
    private readonly stepUpMaxAgeSeconds: number,
    private readonly idleSeconds: number,
    private readonly profiles: ProfileReader,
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
        const profile = await this.profileOf(resolved, caller);
        return {
          authenticated: true,
          user: {
            identityId: record.identityId,
            activeTenantId: record.activeTenantId,
            userId: record.userId,
            ...profile,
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

  /** A removed user keeps no session: this request and the next learn why. */
  async endForRemovedUser(
    session: ActiveSession,
    tenantId: string,
    caller: CallerContext,
  ): Promise<never> {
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

  private async profileOf(session: ActiveSession, caller: CallerContext) {
    const { activeTenantId: tenantId, userId } = session.record;
    if (tenantId === null || userId === null) {
      return { displayName: null, locale: null, organisations: [], organisationId: null };
    }
    const profile = await this.profiles.find(tenantId, userId);
    if (profile === null) {
      return this.endForRemovedUser(session, tenantId, caller);
    }
    return {
      displayName: profile.displayName,
      locale: profile.locale,
      organisations: [...profile.organisations],
      organisationId: activeOrganisation(session.record, profile),
    };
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
