import { Controller, HttpCode, Inject, Req, Res } from '@nestjs/common';
import {
  callbackRoute,
  listSessionsRoute,
  loginRoute,
  logoutRoute,
  revokeOtherSessionsRoute,
  revokeSessionRoute,
  sessionRoute,
  stepUpRoute,
  type LoginFailedCode,
  type LogoutResponse,
  type RevokeSessionsResponse,
  type SessionListResponse,
  type SessionResponse,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import { Public } from '../../platform/authz/public.decorator.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import { ACR_LEVELS } from '../../platform/authz/step-up.js';
import { Route } from '../../platform/http/route.decorator.js';
import {
  clearedSessionCookie,
  clearedTransactionCookie,
  countTransactionCookies,
  parseCookieHeader,
  SESSION_COOKIE,
  sessionCookie,
  transactionCookie,
} from './domain/cookies.js';
import {
  createFailureCounter,
  createRefusalRecorder,
  isPageNavigation,
  refusedSignInLocation,
  refusedStepUpLocation,
} from './auth-navigation.js';
import { sidHashPrefix } from './domain/ids.js';
import { stepUpFailedLocation } from './domain/return-to.js';
import { deviceLabelFrom, type SessionRecord } from './domain/session-record.js';
import { AuthAuditService } from './services/auth-audit.service.js';
import { CsrfRejectedError, SessionNotFoundError } from './services/auth-errors.js';
import { AuthRequestChecks, clientIdOf, noStore } from './auth-request-checks.js';
import {
  AuthFlowService,
  type CallerContext,
  LoginBusyError,
} from './services/auth-flow.service.js';
import { RateLimitedError, RateLimiter } from './services/rate-limiter.js';
import { SessionAccessService } from './services/session-access.service.js';
import { SessionService } from './services/session.service.js';

const loginQuery = z.object({
  return_to: z.string().max(4096).optional(),
  /** `1`: the provider asks for the password even if it still remembers somebody. */
  fresh: z.string().max(1).optional(),
});
const stepUpQuery = z.object({
  acr: z.enum(ACR_LEVELS),
  return_to: z.string().max(4096).optional(),
});
const callbackQuery = z.object({
  code: z.string().max(4096).optional(),
  state: z.string().max(512).optional(),
  error: z.string().max(512).optional(),
});
const sessionRefPattern = /^[A-Za-z0-9_-]{16}$/;

/**
 * Browser session endpoints (ADR-0011 D1, D6, D12), served under the global `/api` prefix.
 *
 * Every handler is `@Public()` to the policy guard on purpose: these routes establish,
 * report and end authentication, so they cannot require an already-authorised principal.
 * Each handler does its own check (session cookie, CSRF, recent sign-in) through
 * `SessionAccessService`, and all of them are rate limited and audited.
 */
@Controller()
export class AuthController {
  private readonly countFailure = createFailureCounter();

  constructor(
    @Inject(AuthFlowService) private readonly flow: AuthFlowService,
    @Inject(SessionAccessService) private readonly access: SessionAccessService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(AuthRequestChecks) private readonly checks: AuthRequestChecks,
    @Inject(AuthAuditService) private readonly audit: AuthAuditService,
    @InjectPinoLogger(AuthController.name) private readonly logger: PinoLogger,
  ) {}

  @Public()
  @Route(loginRoute)
  async login(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const caller = this.checks.callerOf(request);
    // Before the limiter: another site's images or frames must not use up this address's limit.
    await this.requireNavigation(request, caller);
    await this.orBackToApp(request, reply, refusedSignInLocation, async () => {
      const cookies = parseCookieHeader(request.headers.cookie);
      await this.checks.limit('login', caller, request, cookies.get(SESSION_COOKIE), reply);
      const query = loginQuery.safeParse(request.query);
      const start = await this.guardBusy(
        () =>
          this.flow.start(
            {
              returnTo: query.success ? query.data.return_to : undefined,
              forceLogin: query.success && query.data.fresh === '1',
              transactionCookieCount: countTransactionCookies(cookies),
              currentSessionId: cookies.get(SESSION_COOKIE),
            },
            caller,
          ),
        reply,
      );
      noStore(reply);
      void reply
        .header('set-cookie', transactionCookie(start.txCookie.name, start.txCookie.value))
        .redirect(start.redirectUrl, 302);
    });
  }

  @Public()
  @Route(stepUpRoute)
  async stepUp(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const caller = this.checks.callerOf(request);
    await this.requireNavigation(request, caller);
    const asked = stepUpQuery.safeParse(request.query);
    const back = (error: unknown) =>
      refusedStepUpLocation(error, asked.success ? asked.data.return_to : undefined);
    await this.orBackToApp(request, reply, back, async () => {
      const cookies = parseCookieHeader(request.headers.cookie);
      const sid = cookies.get(SESSION_COOKIE);
      await this.checks.limit('stepUp', caller, request, sid, reply);
      const query = stepUpQuery.safeParse(request.query);
      if (!query.success) {
        throw new RequestValidationError([
          { path: 'acr', message: 'Unknown authentication level.' },
        ]);
      }
      const session = await this.access.requireActive(sid, caller);
      const start = await this.guardBusy(
        () =>
          this.flow.start(
            {
              returnTo: query.data.return_to,
              transactionCookieCount: countTransactionCookies(cookies),
              stepUp: { acr: query.data.acr, session },
            },
            caller,
          ),
        reply,
      );
      noStore(reply);
      void reply
        .header('set-cookie', transactionCookie(start.txCookie.name, start.txCookie.value))
        .redirect(start.redirectUrl, 302);
    });
  }

  @Public()
  @Route(callbackRoute)
  async callback(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const caller = this.checks.callerOf(request);
    const cookies = parseCookieHeader(request.headers.cookie);
    noStore(reply);
    const query = callbackQuery.safeParse(request.query);
    try {
      // The transaction is named by `state`; there is no session yet.
      await this.limiter.check('callback', {
        ipHash: caller.ipHash,
        ...clientIdOf(query.success ? query.data.state : undefined),
      });
    } catch (error) {
      if (error instanceof RateLimitedError) {
        await this.checks.auditRateLimit(error, caller, request);
        this.failLogin(reply, 'RATE_LIMITED', null);
        return;
      }
      throw error;
    }
    if (!query.success) {
      this.failLogin(reply, 'LOGIN_TRANSACTION_INVALID', null);
      return;
    }
    const result = await this.flow.callback(
      {
        query: query.data,
        cookies,
        oldSessionId: cookies.get(SESSION_COOKIE),
        userAgentLabel: deviceLabelFrom(headerValue(request.headers['user-agent'])),
      },
      caller,
    );
    if (!result.ok) {
      this.failLogin(reply, result.code, result.txCookieName, result.stepUpReturnTo);
      return;
    }
    void reply
      .header('set-cookie', [
        sessionCookie(result.sessionId),
        clearedTransactionCookie(result.txCookieName),
      ])
      .redirect(result.redirectTo, 302);
  }

  @Public()
  @Route(sessionRoute)
  async getSession(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionResponse> {
    const caller = this.checks.callerOf(request);
    const sid = parseCookieHeader(request.headers.cookie).get(SESSION_COOKIE);
    await this.checks.limit('session', caller, request, sid, reply);
    noStore(reply);
    return this.access.describe(sid, caller);
  }

  @Public()
  @HttpCode(200)
  @Route(logoutRoute)
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<LogoutResponse> {
    const caller = this.checks.callerOf(request);
    const sid = parseCookieHeader(request.headers.cookie).get(SESSION_COOKIE);
    await this.checks.limit('logout', caller, request, sid, reply);
    await this.checks.requireCsrf(request, caller);
    const idpLogout = await this.flow.logout(sid, caller);
    noStore(reply);
    void reply
      .header('set-cookie', clearedSessionCookie())
      .header('clear-site-data', '"cache", "storage"');
    return { idpLogout };
  }

  @Public()
  @Route(listSessionsRoute)
  async listSessions(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionListResponse> {
    const caller = this.checks.callerOf(request);
    const sid = parseCookieHeader(request.headers.cookie).get(SESSION_COOKIE);
    await this.checks.limit('sessions', caller, request, sid, reply);
    const current = await this.access.requireActive(sid, caller);
    const entries = await this.sessions.listFor(current.record);
    await this.audit.record({
      name: 'auth.sessions.listed',
      sidHash: sidHashPrefix(current.hash),
      iss: current.record.iss,
      sub: current.record.sub,
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { count: entries.length },
    });
    noStore(reply);
    return {
      sessions: entries.map((entry) => ({
        sessionRef: entry.sessionRef,
        createdAt: new Date(entry.record.createdAt).toISOString(),
        lastSeenAt: new Date(entry.record.lastSeenAt).toISOString(),
        deviceLabel: entry.record.deviceLabel,
        current: entry.hash === current.hash,
      })),
    };
  }

  @Public()
  @Route(revokeSessionRoute)
  async revokeSession(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RevokeSessionsResponse> {
    const caller = this.checks.callerOf(request);
    const sid = parseCookieHeader(request.headers.cookie).get(SESSION_COOKIE);
    await this.checks.limit('revokeOne', caller, request, sid, reply);
    await this.checks.requireCsrf(request, caller);
    const current = await this.access.requireActive(sid, caller);
    this.access.requireRecentSignIn(current);
    const { sessionRef } = request.params as { sessionRef?: string };
    if (sessionRef === undefined || !sessionRefPattern.test(sessionRef)) {
      throw new SessionNotFoundError();
    }
    if (!(await this.sessions.revokeOne(current, sessionRef, 'device_list'))) {
      throw new SessionNotFoundError();
    }
    await this.auditRevoked(current, caller, 1);
    noStore(reply);
    return { revoked: 1 };
  }

  @Public()
  @Route(revokeOtherSessionsRoute)
  async revokeOtherSessions(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RevokeSessionsResponse> {
    const caller = this.checks.callerOf(request);
    const sid = parseCookieHeader(request.headers.cookie).get(SESSION_COOKIE);
    await this.checks.limit('revokeAll', caller, request, sid, reply);
    await this.checks.requireCsrf(request, caller);
    const current = await this.access.requireActive(sid, caller);
    this.access.requireRecentSignIn(current);
    const revoked = await this.sessions.revokeOthers(current, 'device_list');
    await this.auditRevoked(current, caller, revoked);
    noStore(reply);
    return { revoked };
  }

  /**
   * Sign-in starts only as a top-level page navigation. Browsers that send Fetch Metadata say so;
   * clients that send none are not refused.
   */
  private async requireNavigation(request: FastifyRequest, caller: CallerContext): Promise<void> {
    const mode = headerValue(request.headers['sec-fetch-mode']);
    const dest = headerValue(request.headers['sec-fetch-dest']);
    if (mode === undefined && dest === undefined) {
      return;
    }
    if (mode !== 'navigate' || dest !== 'document') {
      await this.audit.record({
        name: 'auth.csrf.rejected',
        ipHash: caller.ipHash,
        requestId: caller.requestId,
        detail: { reason: 'not-a-navigation' },
      });
      throw new CsrfRejectedError('not-a-navigation');
    }
  }

  /**
   * A page navigation that is refused goes back into the app, which explains it: a person is never
   * left on a page of JSON. Other callers get the problem response as usual.
   */
  private async orBackToApp(
    request: FastifyRequest,
    reply: FastifyReply,
    locationFor: (error: unknown) => string,
    start: () => Promise<void>,
  ): Promise<void> {
    try {
      await start();
    } catch (error) {
      // A frame or an image is refused as before: it is not a person looking at a page.
      const isPage = isPageNavigation(request.headers);
      if (!isPage || error instanceof CsrfRejectedError) throw error;
      createRefusalRecorder(this.logger, this.countFailure)(error, request.id);
      noStore(reply);
      void reply.redirect(locationFor(error), 302);
    }
  }

  private async guardBusy<T>(operation: () => Promise<T>, reply: FastifyReply): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof LoginBusyError || error instanceof RateLimitedError) {
        void reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }

  private auditRevoked(
    current: { hash: string; record: SessionRecord },
    caller: CallerContext,
    count: number,
  ): Promise<void> {
    return this.audit.record({
      name: 'auth.session.revoked',
      sidHash: sidHashPrefix(current.hash),
      iss: current.record.iss,
      sub: current.record.sub,
      tenantId: current.record.activeTenantId,
      userId: current.record.userId,
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { reason: 'device_list', count },
    });
  }

  /**
   * A failed sign-in lands on a fixed page keyed by an allow-listed code, never on the provider
   * again (D1). A failed step-up goes back where it started: the person is still signed in.
   */
  private failLogin(
    reply: FastifyReply,
    code: LoginFailedCode,
    txCookieName: string | null,
    stepUpReturnTo?: string,
  ): void {
    if (txCookieName !== null) {
      void reply.header('set-cookie', clearedTransactionCookie(txCookieName));
    }
    const location =
      stepUpReturnTo === undefined
        ? `/login-failed?code=${code}`
        : stepUpFailedLocation(stepUpReturnTo);
    void reply.redirect(location, 302);
  }
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
