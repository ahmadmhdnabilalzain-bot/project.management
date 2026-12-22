import { sidHashPrefix } from '../domain/ids.js';
import { storeKeys } from '../domain/keys.js';
import { LOGOUT_TOKEN_MAX_AGE_SECONDS, type LogoutTokenClaims } from '../domain/logout-token.js';
import type { SessionRecord } from '../domain/session-record.js';
import {
  LogoutTokenInvalidError,
  type OidcClient,
  SigningKeysUnavailableError,
} from '../ports/oidc-client.port.js';
import type { SessionStore } from '../ports/session-store.port.js';
import type { AuthAuditService } from './auth-audit.service.js';
import { IdentityProviderUnavailableError } from './auth-errors.js';
import type { CallerContext } from './auth-flow.service.js';
import type { SessionService } from './session.service.js';

/** Remembered well past the age at which the token would be refused anyway. */
const SEEN_TTL_MS = 2 * LOGOUT_TOKEN_MAX_AGE_SECONDS * 1000 + 60_000;

export interface BackchannelLogoutDeps {
  readonly store: SessionStore;
  readonly sessions: SessionService;
  readonly oidc: OidcClient;
  readonly audit: AuthAuditService;
  readonly issuer: string;
  readonly log: {
    info(fields: Record<string, unknown>, message: string): void;
    warn(fields: Record<string, unknown>, message: string): void;
  };
  readonly now?: () => number;
}

interface Ended {
  readonly hash: string;
  readonly record: SessionRecord;
}

/** The identity provider telling us a session has ended (ADR-0011 D6). */
export class BackchannelLogoutService {
  private readonly now: () => number;

  constructor(private readonly deps: BackchannelLogoutDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  /** `false`: the token was refused and nothing changed. */
  async handle(logoutToken: string, caller: CallerContext): Promise<boolean> {
    let claims: LogoutTokenClaims;
    try {
      claims = await this.deps.oidc.verifyLogoutToken(logoutToken);
    } catch (error) {
      if (error instanceof SigningKeysUnavailableError) {
        // Our outage, not a bad token: the provider must not be told to give up.
        this.deps.log.warn({ err: error }, 'Signing keys of the identity provider are unavailable');
        throw new IdentityProviderUnavailableError();
      }
      if (!(error instanceof LogoutTokenInvalidError)) throw error;
      return this.refuse(error.reason, caller);
    }
    const seen = storeKeys.logoutTokenSeen(claims.jti);
    if (!(await this.deps.store.putIfAbsent(seen, '1', this.now() + SEEN_TTL_MS))) {
      return this.refuse('replay', caller);
    }
    try {
      await this.end(claims, caller);
    } catch (error) {
      // Not done: the provider must be able to send the same token again.
      await this.deps.store.delete([seen]).catch(() => undefined);
      throw error;
    }
    return true;
  }

  private async end(claims: LogoutTokenClaims, caller: CallerContext): Promise<void> {
    const ended = await this.sessionsNamedBy(claims);
    for (const { hash, record } of ended) {
      await this.deps.sessions.endHere(hash, record, 'backchannel');
      await this.deps.audit.record({
        name: 'auth.session.revoked',
        sidHash: sidHashPrefix(hash),
        identityId: record.identityId,
        tenantId: record.activeTenantId,
        userId: record.userId,
        ipHash: caller.ipHash,
        requestId: caller.requestId,
        detail: { reason: 'backchannel' },
      });
    }
    // Nothing left to end is the usual answer to our own sign-out: logged, not audited (ADR-0011
    // D11 amendment), so that a sign-out is one event in the audit trail.
    if (ended.length === 0) {
      this.deps.log.info(
        { by: claims.sid === null ? 'sub' : 'sid' },
        'Back-channel logout token named no live session',
      );
      return;
    }
    await this.deps.audit.record({
      name: 'auth.backchannel.accepted',
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { by: claims.sid === null ? 'sub' : 'sid', count: ended.length },
    });
  }

  /** With a `sid`, the sessions of that provider session; without, every session of the subject. */
  private async sessionsNamedBy({ sid, sub }: LogoutTokenClaims): Promise<readonly Ended[]> {
    const { sessions, issuer } = this.deps;
    const ofSubject = sub === null ? [] : await sessions.listFor({ iss: issuer, sub });
    if (sid === null) {
      return ofSubject;
    }
    const named = new Map<string, Ended>(
      ofSubject.filter((entry) => entry.record.kcSid === sid).map((entry) => [entry.hash, entry]),
    );
    const indexed = await sessions.hashForProviderSession(issuer, sid);
    const record = indexed === null ? null : await sessions.find(indexed);
    if (indexed !== null) {
      // A step-up may have just taken the named session over: its successor is what to end.
      const found =
        record === null ? await sessions.successorsOf(indexed) : [{ hash: indexed, record }];
      for (const entry of found) named.set(entry.hash, entry);
    }
    return [...named.values()];
  }

  /** Logs and audits why nothing was done. `false`, for the caller to answer with. */
  async refuse(reason: string, caller: CallerContext): Promise<false> {
    this.deps.log.warn({ reason }, 'Back-channel logout token refused');
    await this.deps.audit.record({
      name: 'auth.backchannel.rejected',
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { reason },
    });
    return false;
  }
}
