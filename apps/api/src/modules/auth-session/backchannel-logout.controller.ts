import { Controller, HttpCode, Inject, Req, Res } from '@nestjs/common';
import { backchannelLogoutRoute, PROBLEM_CODES } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { AuthRequestChecks, noStore } from './auth-request-checks.js';
import { BackchannelLogoutService } from './services/backchannel-logout.service.js';

/** A token is a few kilobytes; anything far larger is not one. */
const bodySchema = z.object({ logout_token: z.string().min(1).max(8_192) });

/**
 * Called by the identity provider, server to server: no cookie and no CSRF header, the signed token
 * is the whole authority. The web edge does not forward this path.
 */
@Controller()
export class BackchannelLogoutController {
  constructor(
    @Inject(BackchannelLogoutService) private readonly backchannel: BackchannelLogoutService,
    @Inject(AuthRequestChecks) private readonly checks: AuthRequestChecks,
  ) {}

  @Public()
  @HttpCode(200)
  @Route(backchannelLogoutRoute)
  async backchannelLogout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Record<string, never>> {
    const caller = this.checks.callerOf(request);
    await this.checks.limit('backchannel', caller, request, undefined, reply);
    noStore(reply);
    const body = bodySchema.safeParse(request.body);
    const accepted = body.success
      ? await this.backchannel.handle(body.data.logout_token, caller)
      : await this.backchannel.refuse('malformed-request', caller);
    if (!accepted) {
      // Says nothing about why: the reason is in the log and the audit trail.
      throw new DomainError(PROBLEM_CODES.badRequest, 400, 'The request was refused.');
    }
    return {};
  }
}
