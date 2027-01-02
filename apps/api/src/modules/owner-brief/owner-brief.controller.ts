import { Controller, Inject, Param, Query, Req } from '@nestjs/common';
import {
  getOwnerBriefRoute,
  type OwnerBrief,
  type OwnerBriefQuery,
  ownerBriefQuerySchema,
  PROBLEM_CODES,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  RequirePermission,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { OwnerBriefService } from './owner-brief.service.js';

/** The brief is project-wide, so a role limited to a discipline or a place does not reach it. */
const projectResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) return undefined;
  return { tenantId: principal.tenantId, projectId };
};

@Controller()
export class OwnerBriefController {
  constructor(@Inject(OwnerBriefService) private readonly service: OwnerBriefService) {}

  @Route(getOwnerBriefRoute)
  @RequirePermission('report:view', projectResource)
  async brief(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
    @Query(new ZodValidationPipe(ownerBriefQuerySchema)) query: OwnerBriefQuery,
  ): Promise<OwnerBrief> {
    const principal = getRequestPrincipal(request);
    if (principal === undefined) {
      // The guard answers 401 first; this only protects against a route wired without it.
      throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
    }
    return this.service.read({ principal, projectId }, query);
  }
}
