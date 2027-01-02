import {
  type PayPerson,
  type PayProfilePage,
  type PayProfileQuery,
  payProfileQuerySchema,
  payProfileRoutes,
  type SavePayProfile,
  savePayProfileSchema,
} from '@pm/contracts';
import { Body, Controller, Inject, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { nextLink } from '../../platform/http/next-link.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { PayProfileService } from './pay-profile.service.js';
import { companyPayResource, payActorOf } from './pay-run.actor.js';

/** HTTP transport for a company's pay terms. Every route is a company route. */
@Controller()
export class PayProfileController {
  constructor(@Inject(PayProfileService) private readonly profiles: PayProfileService) {}

  @Route(payProfileRoutes.list)
  @CompanyRoute()
  @RequirePermission('payroll:view', companyPayResource)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId') organisationId: string,
    @Query(new ZodValidationPipe(payProfileQuerySchema)) query: PayProfileQuery,
  ): Promise<PayProfilePage> {
    const page = await this.profiles.list(payActorOf(request), query);
    if (page.nextCursor !== null) {
      const path = payProfileRoutes.list.path.replace('{organisationId}', organisationId);
      reply.header('link', nextLink(path, { limit: query.limit, cursor: page.nextCursor }));
    }
    return page;
  }

  @Route(payProfileRoutes.save)
  @CompanyRoute()
  @RequirePermission('payroll:prepare', companyPayResource)
  save(
    @Req() request: FastifyRequest,
    @Param('workerId', ParseUUIDPipe) workerId: string,
    @Body(new ZodValidationPipe(savePayProfileSchema)) body: SavePayProfile,
  ): Promise<PayPerson> {
    return this.profiles.save(payActorOf(request), workerId, body);
  }
}
