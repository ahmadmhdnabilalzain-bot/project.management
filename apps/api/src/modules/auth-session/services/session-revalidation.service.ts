import { randomUUID } from 'node:crypto';
import { sidHashPrefix } from '../domain/ids.js';
import { storeKeys } from '../domain/keys.js';
import {
  nextRevalidationAt,
  REFRESH_SKEW_MS,
  type SessionRecord,
} from '../domain/session-record.js';
import type { OidcClient } from '../ports/oidc-client.port.js';
import type { SessionStore } from '../ports/session-store.port.js';
import type { AuthAuditService } from './auth-audit.service.js';
import type { RefreshResult } from './refresh-metric.js';
import { PROVIDER_REFUSED, type SessionService } from './session.service.js';
import {
  IdentityProviderUnavailableError,
  NotSignedInError,
  SessionExpiredError,
  SessionRevokedError,
} from './auth-errors.js';
import type { CallerContext } from './auth-flow.service.js';
import type { DataKeyService } from './data-key.service.js';
import { decryptRefreshToken, encryptRefreshToken } from './refresh-token-crypto.js';

/** Longer than the token call's own timeout, so the lock never runs out under a live call. */
const LOCK_TTL_MS = 15_000;
/** A request waits this long for another one's refresh: a little over the token call's timeout. */
const WAIT_STEP_MS = 100;
const WAIT_STEPS = 60;
/** After a failed call, how long the session is served (or refused) without asking again. */
const BACK_OFF_MS = 10_000;
/** An outage still going on after an access token's life is recorded again. */
const OUTAGE_AUDIT_MS = 5 * 60_000;

export interface RevalidatedSession {
  readonly hash: string;
  readonly record: SessionRecord;
}

export interface SessionRevalidationDeps {
  readonly store: SessionStore;
  readonly sessions: SessionService;
  readonly oidc: OidcClient;
  readonly dataKeys: DataKeyService;
  readonly audit: AuthAuditService;
  /** Reports each call to the provider by its result. */
  readonly refreshed: (result: RefreshResult) => void;
  readonly log: {
    warn(fields: Record<string, unknown>, message: string): void;
    error(fields: Record<string, unknown>, message: string): void;
  };
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * Keeps a session honest with the identity provider (ADR-0011 D5): shortly before the access token
 * would expire, one request refreshes it while the others wait. A refusal ends the session. A
 * provider that cannot be reached is tolerated only until the access token expires.
 */
export class SessionRevalidationService {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: SessionRevalidationDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** The record to serve this request with, or the matching 401 or 503. */
  async revalidate(session: RevalidatedSession, caller: CallerContext): Promise<SessionRecord> {
    if (this.now() < session.record.nextRevalidateAt) {
      return session.record;
    }
    const { store } = this.deps;
    const lock = storeKeys.refreshLock(session.hash);
    const owner = randomUUID();
    for (let step = 0; step < WAIT_STEPS; step += 1) {
      const current = await this.current(session.hash);
      if (this.now() < current.nextRevalidateAt) {
        return current;
      }
      if ((await store.get(storeKeys.refreshBackOff(session.hash))) !== null) {
        return this.unrefreshed(current);
      }
      if (await store.putIfAbsent(lock, owner, this.now() + LOCK_TTL_MS)) {
        try {
          return await this.refresh(session.hash, caller);
        } finally {
          if ((await store.get(lock)) === owner) {
            await store.delete([lock]);
          }
        }
      }
      await this.sleep(WAIT_STEP_MS);
    }
    return this.unrefreshed(await this.current(session.hash));
  }

  /** Only ever called by the holder of the lock. */
  private async refresh(hash: string, caller: CallerContext): Promise<SessionRecord> {
    const record = await this.current(hash);
    // Another request may have finished between the last look and taking the lock.
    if (this.now() < record.nextRevalidateAt) {
      return record;
    }
    const token = await this.refreshTokenOf(hash, record);
    // Before the provider rotates: a key failure afterwards would lose the only usable token.
    const key = await this.deps.dataKeys.activeKey();
    const outcome = await this.deps.oidc.refresh(token);
    this.deps.refreshed(outcome.kind);
    if (outcome.kind === 'ok') {
      return this.rotate(hash, record, key, outcome.refreshToken, outcome.expiresInSeconds);
    }
    // Ended by something else during the call: say why, not that the provider refused.
    const latest = await this.current(hash);
    if (latest.rev !== record.rev) {
      return latest;
    }
    if (outcome.kind === 'invalid_grant') {
      await this.recordFailure(hash, latest, outcome.kind, caller);
      await this.deps.sessions.endRefused(hash, latest);
      throw new SessionExpiredError('provider');
    }
    const { status, providerError, cause } = outcome;
    this.deps.log.warn(
      { sid: sidHashPrefix(hash), status, providerError, err: cause },
      'The identity provider could not be reached to revalidate a session',
    );
    // An outage is one event per session, not one per attempt.
    const recorded = storeKeys.refreshFailureRecorded(hash);
    if (await this.deps.store.putIfAbsent(recorded, '1', this.now() + OUTAGE_AUDIT_MS)) {
      await this.recordFailure(hash, latest, outcome.kind, caller);
    }
    await this.deps.store.put(
      storeKeys.refreshBackOff(hash),
      'unavailable',
      this.now() + BACK_OFF_MS,
    );
    return this.unrefreshed(latest);
  }

  private recordFailure(
    hash: string,
    record: SessionRecord,
    reason: 'invalid_grant' | 'unavailable',
    caller: CallerContext,
  ): Promise<void> {
    return this.deps.audit.record({
      name: 'auth.refresh.failure',
      sidHash: sidHashPrefix(hash),
      iss: record.iss,
      sub: record.sub,
      identityId: record.identityId,
      ...(record.activeTenantId === null ? {} : { tenantId: record.activeTenantId }),
      ...(record.userId === null ? {} : { userId: record.userId }),
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { reason },
    });
  }

  private async rotate(
    hash: string,
    spent: SessionRecord,
    key: Awaited<ReturnType<DataKeyService['activeKey']>>,
    refreshToken: string,
    expiresInSeconds: number,
  ): Promise<SessionRecord> {
    // Fenced on `rev` (ADR-0011 D5): a rotation made meanwhile is newer than this one.
    const rotated = await this.deps.sessions.amend(hash, (record) =>
      record.rev !== spent.rev
        ? record
        : {
            ...record,
            rev: record.rev + 1,
            nextRevalidateAt: nextRevalidationAt(this.now(), expiresInSeconds),
            refreshTokenEnc: encryptRefreshToken(refreshToken, key.key, key.kid, hash),
          },
    );
    if (rotated !== null) {
      return rotated;
    }
    // The session ended during the call. The token just issued must not outlive it.
    const inUseElsewhere =
      (await this.deps.sessions.providerSessionWasHandedOn(hash)) ||
      (await this.deps.sessions.providerSessionStillUsed(spent));
    if (!inUseElsewhere) {
      if ((await this.deps.oidc.endIdpSession(refreshToken)) === 'failed') {
        this.deps.log.error(
          { sid: sidHashPrefix(hash) },
          'Identity provider session of an ended session could not be ended',
        );
      }
    }
    return this.current(hash);
  }

  /**
   * Only a token that can never be read again ends the session. A key store or database that fails
   * just now throws through: the session is kept and the next request tries again.
   */
  private async refreshTokenOf(hash: string, record: SessionRecord): Promise<string> {
    const key = await this.deps.dataKeys.keyFor(record.refreshTokenEnc.kid);
    try {
      if (key === undefined) {
        throw new Error('data key missing');
      }
      return decryptRefreshToken(record.refreshTokenEnc, key, hash);
    } catch (error) {
      this.deps.log.error(
        { err: error, sid: sidHashPrefix(hash) },
        'Could not read the refresh token of a session; ending it',
      );
      await this.deps.sessions.revoke(hash, record, 'key_missing');
      throw new SessionRevokedError('key_missing');
    }
  }

  /** The stored record now, or why the session is gone. */
  private async current(hash: string): Promise<SessionRecord> {
    const record = await this.deps.sessions.find(hash);
    if (record !== null) {
      return record;
    }
    const reason = await this.deps.sessions.revocationReason(hash);
    if (reason === PROVIDER_REFUSED) {
      throw new SessionExpiredError('provider');
    }
    throw reason === null ? new NotSignedInError() : new SessionRevokedError(reason);
  }

  /** Serving without a fresh answer is allowed only while the access token itself still holds. */
  private unrefreshed(record: SessionRecord): SessionRecord {
    if (this.now() >= record.nextRevalidateAt + REFRESH_SKEW_MS) {
      throw new IdentityProviderUnavailableError();
    }
    return record;
  }
}
