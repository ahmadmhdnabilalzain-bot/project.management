import { Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  listSubmittalWorkPackagesQuerySchema,
  listSubmittalWorkPackagesRoute,
  type ListSubmittalWorkPackagesQuery,
  PROBLEM_CODES,
  type SubmittalWorkPackagePage,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { nextLink } from '../../../platform/http/next-link.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { submittalRouteResource } from './submittal.resource.js';
import { WorkPackageChoices } from './work-package-choices.js';

@Controller()
export class WorkPackageController {
  constructor(@Inject(WorkPackageChoices) private readonly choices: WorkPackageChoices) {}

  // Whoever may edit a submittal may also create one (`work-package.permission.test.ts`), so this
  // one permission admits both.
  @Route(listSubmittalWorkPackagesRoute)
  @RequirePermission('submittal:create', submittalRouteResource('submittal:create'))
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
    @Query(new ZodValidationPipe(listSubmittalWorkPackagesQuerySchema))
    query: ListSubmittalWorkPackagesQuery,
  ): Promise<SubmittalWorkPackagePage> {
    const principal = getRequestPrincipal(request);
    if (principal === undefined) {
      // The guard answers 401 first; this only protects against a route wired without it.
      throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
    }
    const page = await this.choices.list(principal, projectId, query);
    const { nextCursor, limit } = page.page;
    if (nextCursor !== null) {
      const path = listSubmittalWorkPackagesRoute.path.replace('{projectId}', projectId);
      reply.header(
        'link',
        nextLink(path, { limit, q: query.q, nodeType: query.nodeType, cursor: nextCursor }),
      );
    }
    return page;
  }
}
