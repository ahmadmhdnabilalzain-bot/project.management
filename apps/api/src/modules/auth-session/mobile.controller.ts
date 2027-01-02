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
import { noStore } from './auth-request-checks.js';
import { MobileAccountService } from './services/mobile-account.service.js';

/**
 * The phone app's own two questions (ADR-0021). `@Public()` to the policy guard: the first is asked
 * before sign-in, and the second checks the token itself, because no project or company is chosen yet.
 */
@Controller()
export class MobileController {
  constructor(@Inject(MobileAccountService) private readonly account: MobileAccountService) {}

  @Public()
  @Route(mobileInstallationRoute)
  installation(): MobileInstallation {
    return this.account.installation();
  }

  @Public()
  @Route(mobileMeRoute)
  me(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MobileMe> {
    noStore(reply);
    return this.account.me(request.headers, request.id);
  }
}
