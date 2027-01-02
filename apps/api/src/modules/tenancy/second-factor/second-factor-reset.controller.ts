import { Controller, HttpCode, Inject, Param, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import {
  companyIdParamSchema,
  getSecondFactorResetRoute,
  membershipIdParamSchema,
  requestSecondFactorResetRoute,
  type SecondFactorReset,
} from '@pm/contracts';
import { CompanyRoute, RequirePermission, RequireStepUp } from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { actorOf } from '../actor.js';
import { namedCompanyResource } from '../company.resource.js';
import { SecondFactorResetService } from './second-factor-reset.service.js';

const companyPipe = new ZodValidationPipe(companyIdParamSchema);
const membershipPipe = new ZodValidationPipe(membershipIdParamSchema);

/** Who resets a factor proves their own second factor, and recently. */
const OWN_SECOND_FACTOR = { minAcr: 'pm-mfa', maxAgeSeconds: 300 } as const;

@Controller()
export class SecondFactorResetController {
  constructor(
    @Inject(SecondFactorResetService) private readonly resets: SecondFactorResetService,
  ) {}

  /** Repeating it is safe: while one is waiting, the same one is answered. */
  @Route(requestSecondFactorResetRoute)
  @CompanyRoute()
  @RequirePermission('user:suspend', namedCompanyResource)
  @RequireStepUp(OWN_SECOND_FACTOR)
  @HttpCode(202)
  async request(
    @Req() request: FastifyRequest,
    @Param('companyId', companyPipe) companyId: string,
    @Param('membershipId', membershipPipe) membershipId: string,
  ): Promise<{ resetId: string }> {
    return { resetId: await this.resets.request(actorOf(request), companyId, membershipId) };
  }

  @Route(getSecondFactorResetRoute)
  @CompanyRoute()
  @RequirePermission('user:suspend', namedCompanyResource)
  async latest(
    @Req() request: FastifyRequest,
    @Param('companyId', companyPipe) companyId: string,
    @Param('membershipId', membershipPipe) membershipId: string,
  ): Promise<{ reset: SecondFactorReset | null }> {
    return { reset: await this.resets.latest(actorOf(request), companyId, membershipId) };
  }
}
