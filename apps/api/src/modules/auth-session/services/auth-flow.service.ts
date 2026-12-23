import type { AuthAuditEvent } from '../ports/auth-audit.port.js';
import { endProviderSession } from './provider-logout.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PROBLEM_CODES, type LoginFailedCode } from '@pm/contracts';
import {
  type InvitationAcceptance,
  type InvitationRef,
  isInvitationRefusal,
} from '../../../platform/auth/invitation.js';
import { createVerifiedSignIn } from '../../../platform/auth/verified-sign-in.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { AuthConfig } from '../../../config/index.js';
import type { Database } from '../../../platform/database/database.js';
import { MAX_TX_COOKIES, txCookieName } from '../domain/cookies.js';
import {
  newSessionId,
  sessionHash,
  sha256Hex,
  sidHashPrefix,
  timingSafeEqualStrings,
} from '../domain/ids.js';
import { type AcrLevel } from '../../../platform/authz/step-up.js';
import { storeKeys } from '../domain/keys.js';
import {
  LOGIN_TRANSACTION_TTL_SECONDS,
  loginTransactionSchema,
} from '../domain/login-transaction.js';
import { safeReturnTo } from '../domain/return-to.js';
import { nextRevalidationAt, type SessionRecord } from '../domain/session-record.js';
import {
  IdTokenInvalidError,
  type IdpLogoutResult,
  type OidcClient,
  TokenExchangeError,
} from '../ports/oidc-client.port.js';
import { SessionKeyUnavailableError } from '../ports/session-key-provider.port.js';
import { type SessionStore, SessionStoreUnavailableError } from '../ports/session-store.port.js';
import type { IdentityRepository } from '../repositories/identity.repository.js';
import type { AuthAuditService } from './auth-audit.service.js';
import type { DataKeyService } from './data-key.service.js';
import { encryptRefreshToken } from './refresh-token-crypto.js';
import { RateLimitedError } from './rate-limiter.js';
import type { ActiveSession } from './session-access.service.js';
import type { SessionService } from './session.service.js';
import { raiseSession, type RaiseOutcome } from './session-raise.js';
import { isNewAuthentication, keptAcrossStepUp, unmetStepUp } from './step-up-rules.js';

/**
 * Pending-login cap per address (ADR-0011 D11). A site office of about 100 people shares one
 * address and may all sign in at the start of a shift; 200 covers that with retries and is
 * still 2% of the global cap.
 */
export const PENDING_PER_IP = 200;

/** 503: too many logins are in flight; the caller retries shortly. */
export class LoginBusyError extends DomainError {
  constructor(readonly retryAfterSeconds = 30) {
    super(PROBLEM_CODES.loginBusy, 503, 'Sign-in is busy. Try again shortly.');
  }
}

export interface LoginStart {
  readonly redirectUrl: string;
  readonly txCookie: { readonly name: string; readonly value: string };
}

export type CallbackResult =
  | {
      readonly ok: true;
      readonly redirectTo: string;
      readonly sessionId: string;
      readonly txCookieName: string;
    }
  | {
      readonly ok: false;
      readonly code: LoginFailedCode;
      readonly txCookieName: string | null;
      /** Set when what failed was a step-up: the page it started from. */
      readonly stepUpReturnTo?: string;
    };

export interface CallerContext {
  readonly ipHash: string;
  readonly requestId?: string;
}

const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/**
 * The login, callback and logout flows of ADR-0011 D1 and D6. HTTP concerns (cookies,
 * headers, redirects) stay in the controller; this class decides outcomes.
 */
export class AuthFlowService {
  constructor(
    private readonly deps: {
      readonly store: SessionStore;
      readonly sessions: SessionService;
      readonly oidc: OidcClient;
      readonly dataKeys: DataKeyService;
      readonly identities: IdentityRepository;
      readonly database: Database;
      readonly audit: AuthAuditService;
      readonly invitations: InvitationAcceptance;
      readonly config: AuthConfig;
      readonly log: {
        warn(fields: Record<string, unknown>, message: string): void;
        error(fields: Record<string, unknown>, message: string): void;
      };
      readonly now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private get redirectUri(): string {
    return `${this.deps.config.publicOrigin}/api/auth/callback`;
  }

  async start(
    input: {
      returnTo: string | undefined;
      transactionCookieCount: number;
      /** The browser's session when sign-in starts, which the new one replaces. */
      currentSessionId?: string | undefined;
      /** Raises an active session to a level: the same person authenticates again. */
      stepUp?: { readonly acr: AcrLevel; readonly session: ActiveSession } | undefined;
      /** The invitation this sign-in accepts. */
      invitation?: InvitationRef | undefined;
      /** The person types the password, whatever the provider remembers. */
      forceLogin?: boolean | undefined;
    },
    caller: CallerContext,
  ): Promise<LoginStart> {
    if (input.transactionCookieCount >= MAX_TX_COOKIES) {
      throw new RateLimitedError(60, 'client', 'login');
    }
    const state = randomToken();
    const nonce = randomToken();
    const codeVerifier = randomToken();
    const txId = randomToken();
    const txHash = sha256Hex(txId);
    const nowMs = this.now();
    const expireAtMs = nowMs + LOGIN_TRANSACTION_TTL_SECONDS * 1000;
    const { config, store } = this.deps;

    const reservation = await store.reservePendingLogin({
      nowMs,
      member: txHash,
      expireAtMs,
      globalCap: config.maxPendingLoginTransactions,
      ipCap: PENDING_PER_IP,
      globalKey: storeKeys.pendingLoginsGlobal,
      ipKey: storeKeys.pendingLoginsFor(caller.ipHash),
    });
    if (reservation !== 'reserved') {
      this.deps.log.warn({ reservation }, 'Pending login cap reached');
      throw new LoginBusyError();
    }
    try {
      await store.put(
        storeKeys.loginTransaction(txHash),
        JSON.stringify({
          state,
          nonce,
          codeVerifier,
          returnTo: safeReturnTo(input.returnTo),
          createdAt: nowMs,
          ipHash: caller.ipHash,
          ...(input.currentSessionId === undefined || input.currentSessionId === ''
            ? {}
            : { replaces: sessionHash(input.currentSessionId) }),
          ...(input.invitation === undefined ? {} : { invitation: input.invitation }),
          ...(input.stepUp === undefined
            ? {}
            : {
                replaces: input.stepUp.session.hash,
                stepUp: { acr: input.stepUp.acr, sub: input.stepUp.session.record.sub },
              }),
        }),
        expireAtMs,
      );
    } catch (error) {
      await store
        .releasePendingLogin({
          member: txHash,
          globalKey: storeKeys.pendingLoginsGlobal,
          ipKey: storeKeys.pendingLoginsFor(caller.ipHash),
        })
        .catch(() => undefined);
      throw error;
    }
    await this.recordStart(input.stepUp, caller);
    return {
      redirectUrl: this.deps.oidc.authorizationUrl({
        state,
        nonce,
        codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
        redirectUri: this.redirectUri,
        askAddress: input.invitation !== undefined,
        reauthenticate: input.stepUp === undefined ? undefined : { acr: input.stepUp.acr },
        forceLogin: input.invitation !== undefined || input.forceLogin === true,
      }),
      txCookie: { name: txCookieName(sha256Hex(state)), value: txId },
    };
  }

  private recordStart(
    stepUp: { readonly acr: AcrLevel; readonly session: ActiveSession } | undefined,
    caller: CallerContext,
  ): Promise<void> {
    const from = { ipHash: caller.ipHash, requestId: caller.requestId };
    if (stepUp === undefined) {
      return this.deps.audit.record({
        ...from,
        name: 'auth.login.started',
        detail: { step_up: false },
      });
    }
    const { hash, record } = stepUp.session;
    return this.deps.audit.record({
      ...from,
      name: 'auth.stepup.requested',
      sidHash: sidHashPrefix(hash),
      iss: record.iss,
      sub: record.sub,
      identityId: record.identityId,
      ...(record.activeTenantId === null ? {} : { tenantId: record.activeTenantId }),
      ...(record.userId === null ? {} : { userId: record.userId }),
      detail: { minAcr: stepUp.acr },
    });
  }

  async callback(
    input: {
      readonly query: {
        readonly code?: string | undefined;
        readonly state?: string | undefined;
        readonly error?: string | undefined;
      };
      readonly cookies: ReadonlyMap<string, string>;
      readonly oldSessionId: string | undefined;
      readonly userAgentLabel: string;
    },
    caller: CallerContext,
  ): Promise<CallbackResult> {
    const fail = async (
      code: LoginFailedCode,
      cookieName: string | null,
      why?: string,
      reason?: string,
    ): Promise<CallbackResult> => {
      await this.deps.audit.record({
        name: 'auth.login.failure',
        ipHash: caller.ipHash,
        requestId: caller.requestId,
        detail: { code, ...(reason === undefined ? {} : { reason }) },
      });
      if (why !== undefined) {
        this.deps.log.warn({ code, why }, 'Login callback failed');
      }
      return {
        ok: false,
        code,
        txCookieName: cookieName,
        ...(stepUpReturnTo === null ? {} : { stepUpReturnTo }),
      };
    };
    // Set once the transaction is known to be a step-up: its failures go back where it started.
    let stepUpReturnTo: string | null = null;

    const { state, code, error } = input.query;
    if (state === undefined || state === '') {
      return fail('LOGIN_TRANSACTION_INVALID', null);
    }
    const cookieName = txCookieName(sha256Hex(state));
    const txId = input.cookies.get(cookieName);
    if (txId === undefined || txId === '') {
      return fail('LOGIN_TRANSACTION_INVALID', cookieName);
    }

    let rawTx: string | null;
    try {
      const txHash = sha256Hex(txId);
      rawTx = await this.deps.store.getAndDelete(storeKeys.loginTransaction(txHash));
      await this.deps.store
        .releasePendingLogin({
          member: txHash,
          globalKey: storeKeys.pendingLoginsGlobal,
          ipKey: storeKeys.pendingLoginsFor(caller.ipHash),
        })
        .catch(() => undefined);
    } catch (storeError) {
      return fail('SESSION_STORE_UNAVAILABLE', cookieName, String(storeError));
    }
    const tx = loginTransactionSchema.safeParse(rawTx === null ? null : safeJson(rawTx));
    if (!tx.success) {
      return fail('LOGIN_TRANSACTION_INVALID', cookieName);
    }
    if (tx.data.stepUp !== undefined) stepUpReturnTo = tx.data.returnTo;
    if (!timingSafeEqualStrings(state, tx.data.state)) {
      return fail('STATE_MISMATCH', cookieName);
    }
    if (error !== undefined) {
      // Logged (the provider's text is never shown to the browser), and nothing is exchanged.
      return fail('IDP_ERROR', cookieName, `provider error: ${error.slice(0, 80)}`);
    }
    if (code === undefined || code === '') {
      return fail('IDP_ERROR', cookieName, 'no authorization code');
    }

    // Set once the provider has opened a session: every refusal after that must end it, or the
    // next attempt silently reuses the refused account.
    let issuedRefreshToken: string | undefined;
    // Who the provider's new session is for, once its ID token is verified.
    let issuedFor: { iss: string; sub: string; kcSid: string | null } | null = null;
    const { stepUp } = tx.data;
    /** Never ends a provider session that a session of ours lives on. */
    const inUse = async (): Promise<boolean> => {
      // Unverified during a step-up: it may be the signed-in person's own, so it is left alone.
      if (issuedFor === null) return stepUp !== undefined;
      const { iss, sub, kcSid } = issuedFor;
      if (kcSid === null) return false;
      // The store cannot be asked: a step-up may be on the person's own session, a sign-in is not.
      return this.deps.sessions.providerSessionInUse({ iss, sub, kcSid }).catch((err: unknown) => {
        this.deps.log.warn({ err }, 'Could not tell whether a provider session is in use');
        return stepUp !== undefined;
      });
    };
    const refuse = async (
      refusal: LoginFailedCode,
      why?: string,
      reason?: string,
    ): Promise<CallbackResult> => {
      if (
        issuedRefreshToken !== undefined &&
        !(await inUse()) &&
        (await this.deps.oidc.endIdpSession(issuedRefreshToken)) === 'failed'
      ) {
        this.deps.log.error(
          { code: refusal },
          'Identity provider session of a refused sign-in could not be ended',
        );
      }
      return fail(refusal, cookieName, why, reason);
    };
    let raised: SessionRecord | null = null;
    const recordStepUpFailure = (): Promise<void> =>
      this.deps.audit.record({
        name: 'auth.stepup.failure',
        tenantId: raised?.activeTenantId ?? null,
        userId: raised?.userId ?? null,
        ...(raised === null
          ? {}
          : { iss: raised.iss, sub: raised.sub, identityId: raised.identityId }),
        ipHash: caller.ipHash,
        requestId: caller.requestId,
        detail: { code: 'STEP_UP_NOT_SATISFIED' },
      });
    const refuseStepUp = async (why: string): Promise<CallbackResult> => {
      await recordStepUpFailure();
      return refuse('STEP_UP_NOT_SATISFIED', why);
    };
    /** A step-up that threw ends in a failure entry too, whatever the reason. */
    const broken = async (refusal: LoginFailedCode, why?: string): Promise<CallbackResult> => {
      if (stepUp !== undefined) await recordStepUpFailure();
      return refuse(refusal, why);
    };

    try {
      if (stepUp !== undefined && tx.data.replaces !== undefined) {
        raised = await this.deps.sessions.find(tx.data.replaces);
      }
      const tokens = await this.deps.oidc.exchangeCode({
        code,
        codeVerifier: tx.data.codeVerifier,
        redirectUri: this.redirectUri,
      });
      issuedRefreshToken = tokens.refreshToken;
      const claims = await this.deps.oidc.verifyIdToken(tokens.idToken, { nonce: tx.data.nonce });
      issuedFor = { iss: claims.iss, sub: claims.sub, kcSid: claims.sid };

      const { invitation } = tx.data;
      if (invitation !== undefined) {
        const leeway = this.deps.config.clockLeewaySeconds;
        const started = { startedAtMs: tx.data.createdAt, leewaySeconds: leeway };
        // Asked for with `prompt=login`: a remembered session must not accept for someone else.
        if (!isNewAuthentication(claims, started)) {
          throw await this.deps.invitations.refuseSignIn(invitation, 'authentication_not_new');
        }
        const signIn = createVerifiedSignIn({
          issuer: claims.iss,
          subject: claims.sub,
          verifiedAddress: claims.verifiedEmail,
        });
        await this.deps.invitations.acceptInvitation(signIn, invitation);
      }

      const identity = await this.deps.identities.findIdentityId(claims.iss, claims.sub);
      const tenants = identity === null ? [] : await this.deps.identities.tenantsFor(identity);
      if (stepUp !== undefined) {
        const unmet = unmetStepUp(
          stepUp,
          claims,
          raised,
          { startedAtMs: tx.data.createdAt, leewaySeconds: this.deps.config.clockLeewaySeconds },
          tenants,
        );
        if (unmet !== null) {
          return await refuseStepUp(unmet);
        }
      }

      if (identity === null || tenants.length === 0) {
        return await refuse('IDENTITY_NOT_LINKED');
      }
      // A person who just accepted an invitation lands in the tenant that invited them.
      const activeTenantId =
        invitation?.tenantId ?? (tenants.length === 1 ? (tenants[0] ?? null) : null);
      const userId =
        activeTenantId === null
          ? null
          : await this.deps.database.withTenant(activeTenantId, (tx2) =>
              this.deps.identities.findUserIdInTenant(tx2, identity),
            );

      // A raised session keeps what it had chosen, and the audit trail says the same.
      const seat = raised === null ? { activeTenantId, userId } : keptAcrossStepUp(raised);
      const eventId = randomUUID();

      const sessionId = newSessionId();
      const hash = sessionHash(sessionId);
      const dataKey = await this.deps.dataKeys.activeKey();
      const nowMs = this.now();
      const record: SessionRecord = {
        v: 1,
        identityId: identity,
        activeProjectId: null,
        ...seat,
        iss: claims.iss,
        sub: claims.sub,
        kcSid: claims.sid,
        createdAt: raised?.createdAt ?? nowMs,
        lastSeenAt: nowMs,
        // A step-up never lengthens a session (ADR-0011 D5).
        absoluteExpiresAt:
          raised?.absoluteExpiresAt ?? nowMs + this.deps.config.absoluteSeconds * 1000,
        authTime: claims.authTimeSeconds * 1000,
        acr: claims.acr,
        amr: [...claims.amr],
        authEventId: eventId,
        rev: 0,
        nextRevalidateAt: nextRevalidationAt(nowMs, tokens.expiresInSeconds),
        deviceLabel: input.userAgentLabel,
        ipHash: caller.ipHash,
        refreshTokenEnc: encryptRefreshToken(tokens.refreshToken, dataKey.key, dataKey.kid, hash),
      };
      // What the browser held before. It is remembered from `/login`, because a `SameSite=Strict`
      // cookie does not come back with the redirect from another site.
      const replaced = new Set(
        [
          tx.data.replaces,
          input.oldSessionId === undefined ? undefined : sessionHash(input.oldSessionId),
        ].filter((old) => old !== undefined),
      );
      const authenticated: AuthAuditEvent = {
        name: stepUp === undefined ? 'auth.login.success' : 'auth.stepup.reauthenticated',
        sidHash: sidHashPrefix(hash),
        sessionHash: hash,
        eventId,
        iss: claims.iss,
        sub: claims.sub,
        identityId: identity,
        tenantId: seat.activeTenantId,
        userId: seat.userId,
        ipHash: caller.ipHash,
        requestId: caller.requestId,
        detail: { acr: claims.acr, eventId },
      };

      if (raised !== null && tx.data.replaces !== undefined) {
        let ended: readonly string[] = [];
        let outcome: RaiseOutcome;
        try {
          outcome = await raiseSession(this.deps, {
            replaces: { hash: tx.data.replaces, record: raised },
            hash,
            record,
            reauthenticated: authenticated,
            raised: {
              name: 'auth.stepup.success',
              sidHash: sidHashPrefix(hash),
              identityId: identity,
              tenantId: seat.activeTenantId,
              userId: seat.userId,
              ipHash: caller.ipHash,
              requestId: caller.requestId,
              detail: { acr: claims.acr, eventId },
            },
            onEvicted: (hashes) => {
              ended = hashes;
            },
          });
        } finally {
          await this.auditEvictions(ended, { identity, ...seat }, caller);
        }
        if (!outcome.ok) return await refuseStepUp(outcome.why);
        replaced.delete(tx.data.replaces);
        const before = tx.data.replaces;
        try {
          if (
            raised.kcSid !== claims.sid &&
            !(await this.deps.sessions.providerSessionStillUsed(raised))
          ) {
            await endProviderSession(this.deps, before, raised);
          }
          for (const oldHash of replaced) await this.replaceSession(oldHash, claims.sid);
        } catch (failure) {
          this.deps.log.error({ err: failure }, 'Clean-up after a step-up failed');
        }
      } else {
        // Replace first: the browser's old session goes before the new one is written (D1 step 7).
        for (const oldHash of replaced) await this.replaceSession(oldHash, claims.sid);
        const evicted = await this.deps.sessions.create(record, hash);
        const chained = await this.deps.audit.recordEvidence(authenticated);
        const tenantId = seat.activeTenantId;
        if (chained && tenantId !== null) {
          await this.deps.sessions.amend(hash, (current) => ({
            ...current,
            authEventTenantId: tenantId,
          }));
        }
        await this.auditEvictions(evicted, { identity, ...seat }, caller);
      }
      return { ok: true, redirectTo: tx.data.returnTo, sessionId, txCookieName: cookieName };
    } catch (failure) {
      if (isInvitationRefusal(failure)) {
        return refuse('INVITATION_INVALID', undefined, failure.refusalReason);
      }
      if (failure instanceof TokenExchangeError) {
        return broken('TOKEN_EXCHANGE_FAILED', failure.message);
      }
      if (failure instanceof IdTokenInvalidError) {
        return broken('ID_TOKEN_INVALID', failure.reason);
      }
      if (
        failure instanceof SessionStoreUnavailableError ||
        failure instanceof SessionKeyUnavailableError
      ) {
        this.deps.log.error(
          { err: failure },
          'Session store or key provider unavailable during login',
        );
        return broken('SESSION_STORE_UNAVAILABLE');
      }
      this.deps.log.error({ err: failure }, 'Unexpected error during login callback');
      return broken('LOGIN_FAILED');
    }
  }

  private async auditEvictions(
    evicted: readonly string[],
    who: { identity: string; activeTenantId: string | null; userId: string | null },
    caller: CallerContext,
  ): Promise<void> {
    for (const hash of evicted) {
      await this.deps.audit.record({
        name: 'auth.session.revoked',
        sidHash: sidHashPrefix(hash),
        identityId: who.identity,
        tenantId: who.activeTenantId,
        userId: who.userId,
        ipHash: caller.ipHash,
        requestId: caller.requestId,
        detail: { reason: 'cap_exceeded' },
      });
    }
  }

  /**
   * Always destroys the local session, then ends the identity-provider session server to server
   * (ADR-0011 D6). In that order: the provider posts its back-channel logout before it answers, and
   * that call must find nothing left to revoke. A missing session is a success.
   */
  async logout(sessionId: string | undefined, caller: CallerContext): Promise<IdpLogoutResult> {
    let found = sessionId === undefined ? null : await this.deps.sessions.peek(sessionId);
    if (found !== null) await this.deps.sessions.destroy(found.hash, found.record);
    // A step-up may be putting a new session in this one's place: signing out ends that too.
    if (sessionId !== undefined) {
      for (const next of await this.deps.sessions.successorsOf(sessionHash(sessionId))) {
        await this.deps.sessions.destroy(next.hash, next.record);
        found ??= next;
      }
    }
    let outcome: IdpLogoutResult = 'already_ended';
    if (found !== null) {
      outcome = await this.endIdp(found.hash, found.record, caller);
    }
    await this.deps.audit.record({
      name: 'auth.logout',
      tenantId: found?.record.activeTenantId ?? null,
      userId: found?.record.userId ?? null,
      ...(found === null
        ? {}
        : {
            sidHash: sidHashPrefix(found.hash),
            iss: found.record.iss,
            sub: found.record.sub,
            identityId: found.record.identityId,
          }),
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { idp: outcome },
    });
    return outcome;
  }

  private async endIdp(
    hash: string,
    record: SessionRecord,
    caller: CallerContext,
  ): Promise<IdpLogoutResult> {
    const outcome = await endProviderSession(this.deps, hash, record);
    if (outcome !== 'unreadable') {
      return outcome;
    }
    await this.deps.audit.record({
      name: 'auth.session.revoked',
      sidHash: sidHashPrefix(hash),
      tenantId: record.activeTenantId,
      userId: record.userId,
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { reason: 'key_missing' },
    });
    return 'failed';
  }

  /**
   * Ends the session a new sign-in replaces. Its provider session is ended too, unless the new
   * sign-in reuses it.
   */
  private async replaceSession(hash: string, newKcSid: string | null): Promise<void> {
    const old = await this.deps.sessions.find(hash);
    if (old === null) {
      return;
    }
    if (old.kcSid !== null && old.kcSid === newKcSid) {
      await this.deps.sessions.destroyHandingOn(hash, old);
      return;
    }
    await this.deps.sessions.destroy(hash, old);
    if (!(await this.deps.sessions.providerSessionStillUsed(old))) {
      await endProviderSession(this.deps, hash, old);
    }
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
