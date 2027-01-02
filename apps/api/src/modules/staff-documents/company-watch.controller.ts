import { Controller, Inject, Query, Req, Res } from '@nestjs/common';
import {
  type ExpiryWatch,
  type ExpiryWatchQuery,
  expiryWatchQuerySchema,
  expiryWatchRoute,
  type HeldCompanies,
  heldCompaniesRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { companyActorOf } from './company-actor.js';
import { CompanyWatchService } from './company-watch.service.js';
import { setNextLink } from './cursor.js';
import { companyPapers } from './documents.resources.js';

/** HTTP transport for the reads across a company's own papers. */
@Controller()
export class CompanyWatchController {
  constructor(@Inject(CompanyWatchService) private readonly service: CompanyWatchService) {}

  @Route(expiryWatchRoute)
  @CompanyRoute()
  @RequirePermission('expiry_watch:view', companyPapers)
  async expiring(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(expiryWatchQuerySchema)) query: ExpiryWatchQuery,
  ): Promise<ExpiryWatch> {
    const watch = await this.service.expiring(companyActorOf(request), query);
    setNextLink(reply, request.url, query, watch.page.nextCursor);
    return watch;
  }

  @Route(heldCompaniesRoute)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async held(@Req() request: FastifyRequest): Promise<HeldCompanies> {
    return this.service.held(companyActorOf(request));
  }
}
