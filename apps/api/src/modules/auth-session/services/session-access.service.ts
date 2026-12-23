import type { SessionResponse } from '@pm/contracts';
import { StepUpRequiredError } from '../../../platform/authz/step-up.js';
import { activeOrganisation } from '../domain/organisation.js';
import type { SessionRecord } from '../domain/session-record.js';
import type { StoredProfile } from '../repositories/participation.repository.js';
import { NotSignedInError, SessionExpiredError, SessionRevokedError } from './auth-errors.js';
import type { RemovedUserSessions } from './removed-user-sessions.js';
import type { AuthAuditService } from './auth-audit.service.js';
import type { CallerContext } from './auth-flow.service.js';
import type { SessionRevalidationService } from './session-revalidation.service.js';
import type { SessionService } from './session.service.js';

export interface ActiveSession {
  readonly hash: string;
  readonly record: SessionRecord;
}

export interface ProfileReader {
  /** What the roles held in the company permit; nothing for a company that is not the user's. */
  companyPermissions(
    tenantId: string,
    userId: string,
    organisationId: string,
  ): Promise<readonly string[]>;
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
    private readonly removed: RemovedUserSessions,
    private readonly revalidation: SessionRevalidationService,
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
      case 'refused':
        throw new SessionExpiredError('provider');
      case 'expired':
        await this.recordExpiry(resolved.limit, resolved.record, caller);
        throw new SessionExpiredError(resolved.limit);
      case 'active': {
        const record = await this.revalidation.revalidate(resolved, caller);
        const profile = await this.profileOf({ hash: resolved.hash, record }, caller);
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
    activity: { readonly isBackground?: boolean } = {},
  ): Promise<ActiveSession> {
    if (sessionId === undefined || sessionId === '') {
      throw new NotSignedInError();
    }
    const resolved = await this.sessions.resolve(sessionId, activity);
    switch (resolved.kind) {
      case 'none':
        throw new NotSignedInError();
      case 'revoked':
        throw new SessionRevokedError(resolved.reason);
      case 'refused':
        throw new SessionExpiredError('provider');
      case 'expired':
        await this.recordExpiry(resolved.limit, resolved.record, caller);
        throw new SessionExpiredError(resolved.limit);
      case 'active':
        return {
          hash: resolved.hash,
          record: await this.revalidation.revalidate(resolved, caller),
        };
    }
  }

  private async profileOf(session: ActiveSession, caller: CallerContext) {
    const { activeTenantId: tenantId, userId } = session.record;
    if (tenantId === null || userId === null) {
      return {
        displayName: null,
        locale: null,
        organisations: [],
        organisationId: null,
        companyPermissions: [],
      };
    }
    const profile = await this.profiles.find(tenantId, userId);
    if (profile === null) {
      return this.removed.end(session, tenantId, caller);
    }
    const organisationId = activeOrganisation(session.record, profile);
    return {
      displayName: profile.displayName,
      locale: profile.locale,
      organisations: [...profile.organisations],
      organisationId,
      companyPermissions:
        organisationId === null
          ? []
          : [...(await this.profiles.companyPermissions(tenantId, userId, organisationId))],
    };
  }

  /** Sensitive actions need a sign-in no older than the configured age (ADR-0011 D12). */
  requireRecentSignIn(session: ActiveSession): void {
    if (this.now() - session.record.authTime > this.stepUpMaxAgeSeconds * 1000) {
      throw new StepUpRequiredError({
        minAcr: 'pm-password',
        maxAgeSeconds: this.stepUpMaxAgeSeconds,
      });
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
