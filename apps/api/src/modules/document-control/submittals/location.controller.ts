import { Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  type ListLocationsQuery,
  listLocationsQuerySchema,
  listProjectLocationsRoute,
  type LocationPage,
  PROBLEM_CODES,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { nextLink } from '../../../platform/http/next-link.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { LocationList } from '../../project-structure/location-list.js';
import { submittalRouteResource } from './submittal.resource.js';

@Controller()
export class LocationController {
  constructor(@Inject(LocationList) private readonly locations: LocationList) {}

  // The action the work package choices ask for: a person who may prepare records.
  @Route(listProjectLocationsRoute)
  @RequirePermission('submittal:create', submittalRouteResource('submittal:create'))
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
    @Query(new ZodValidationPipe(listLocationsQuerySchema)) query: ListLocationsQuery,
  ): Promise<LocationPage> {
    const principal = getRequestPrincipal(request);
    if (principal === undefined) {
      // The guard answers 401 first; this only protects against a route wired without it.
      throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
    }
    const page = await this.locations.list(principal.tenantId, projectId, query);
    const { nextCursor, limit } = page.page;
    if (nextCursor !== null) {
      const path = listProjectLocationsRoute.path.replace('{projectId}', projectId);
      reply.header('link', nextLink(path, { limit, cursor: nextCursor }));
    }
    return page;
  }
}
