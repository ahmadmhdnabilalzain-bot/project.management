import {
  type MobileInstallation,
  mobileInstallationRoute,
  type MobileMe,
  mobileMeRoute,
} from '@pm/contracts';
import { Controller, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../platform/authz/public.decorator.js';
import { Route } from '../../platform/http/route.decorator.js';
import { AuthRequestChecks, noStore } from './auth-request-checks.js';
import { MobileAccountService } from './services/mobile-account.service.js';
import type { LimitedEndpoint } from './services/rate-limiter.js';

/**
 * The phone app's own two questions (ADR-0021). `@Public()` to the policy guard: the first is asked
 * before sign-in, and the second checks the token itself, because no project or company is chosen yet.
 * Both are therefore counted per address here, before anything of the request is read.
 */
@Controller()
export class MobileController {
  constructor(
    @Inject(MobileAccountService) private readonly account: MobileAccountService,
    @Inject(AuthRequestChecks) private readonly checks: AuthRequestChecks,
  ) {}

  @Public()
  @Route(mobileInstallationRoute)
  async installation(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MobileInstallation> {
    await this.limit('mobileInstallation', request, reply);
    return this.account.installation();
  }

  @Public()
  @Route(mobileMeRoute)
  async me(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MobileMe> {
    noStore(reply);
    await this.limit('mobileMe', request, reply);
    return this.account.me(request.headers, request.id);
  }

  private limit(endpoint: LimitedEndpoint, request: FastifyRequest, reply: FastifyReply) {
    return this.checks.limit(endpoint, this.checks.callerOf(request), request, undefined, reply);
  }
}
