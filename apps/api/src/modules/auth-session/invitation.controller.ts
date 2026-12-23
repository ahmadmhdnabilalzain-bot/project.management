import { Controller, HttpCode, Inject, Req, Res } from '@nestjs/common';
import {
  invitationBodySchema,
  type InvitationPreviewResponse,
  type InvitationStartResponse,
  previewInvitationRoute,
  startInvitationRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { InvitationAcceptance } from '../../platform/auth/invitation.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import { Public } from '../../platform/authz/public.decorator.js';
import { Route } from '../../platform/http/route.decorator.js';
import { AuthRequestChecks, noStore } from './auth-request-checks.js';
import { INVITATION_ACCEPTANCE } from './auth-session.tokens.js';
import {
  countTransactionCookies,
  parseCookieHeader,
  SESSION_COOKIE,
  transactionCookie,
} from './domain/cookies.js';
import { AuthFlowService } from './services/auth-flow.service.js';
import type { LimitedEndpoint } from './services/rate-limiter.js';

/**
 * An invitation before anyone is signed in (design auth-session-slice-2 section 4). The token is
 * the caller's proof; it travels in the body, never in a URL the server sees. `@Public()` to the
 * policy guard because there is no principal yet; both routes check CSRF and are rate limited.
 */
@Controller()
export class InvitationController {
  constructor(
    @Inject(INVITATION_ACCEPTANCE) private readonly invitations: InvitationAcceptance,
    @Inject(AuthFlowService) private readonly flow: AuthFlowService,
    @Inject(AuthRequestChecks) private readonly checks: AuthRequestChecks,
  ) {}

  @Public()
  @HttpCode(200)
  @Route(previewInvitationRoute)
  async preview(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<InvitationPreviewResponse> {
    const { token } = await this.accept('invitationPreview', request, reply);
    return this.invitations.previewInvitation(token);
  }

  @Public()
  @HttpCode(200)
  @Route(startInvitationRoute)
  async start(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<InvitationStartResponse> {
    const { token, caller, cookies } = await this.accept('invitationStart', request, reply);
    // A token nobody can accept is refused here, before anyone types a password.
    await this.invitations.previewInvitation(token);
    const login = await this.flow.start(
      {
        returnTo: undefined,
        transactionCookieCount: countTransactionCookies(cookies),
        currentSessionId: cookies.get(SESSION_COOKIE),
        invitation: this.invitations.invitationRef(token),
      },
      caller,
    );
    void reply.header('set-cookie', transactionCookie(login.txCookie.name, login.txCookie.value));
    return { authorizationUrl: login.redirectUrl };
  }

  /** What both routes check before they read the token. */
  private async accept(endpoint: LimitedEndpoint, request: FastifyRequest, reply: FastifyReply) {
    const caller = this.checks.callerOf(request);
    const cookies = parseCookieHeader(request.headers.cookie);
    await this.checks.limit(endpoint, caller, request, cookies.get(SESSION_COOKIE), reply);
    await this.checks.requireCsrf(request, caller);
    noStore(reply);
    const body = invitationBodySchema.safeParse(request.body);
    if (!body.success) {
      throw RequestValidationError.fromZod(body.error);
    }
    return { token: body.data.token, caller, cookies };
  }
}
