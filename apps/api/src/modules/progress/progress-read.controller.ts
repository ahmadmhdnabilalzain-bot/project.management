import { Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  getProgressOverviewRoute,
  getProgressSeriesRoute,
  listProgressNodesRoute,
  PROBLEM_CODES,
  type ProgressNodePage,
  type ProgressNodesQuery,
  progressNodesQuerySchema,
  type ProgressOverview,
  type ProgressOverviewQuery,
  progressOverviewQuerySchema,
  type ProgressSeries,
  type ProgressSeriesQuery,
  progressSeriesQuerySchema,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { ProgressReadService } from './progress-read.service.js';
import {
  leafVisibilityOf,
  nodeListResource,
  overviewResource,
  seriesResource,
} from './progress.resource.js';
import { SeriesReadService } from './series/series-read.service.js';
import { nextLink } from '../../platform/http/next-link.js';

const idPipe = new ZodValidationPipe(z.uuid());

function principalOf(request: FastifyRequest): Principal {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return principal;
}

/** HTTP transport of the progress reads. */
@Controller()
export class ProgressReadController {
  constructor(
    @Inject(ProgressReadService) private readonly service: ProgressReadService,
    @Inject(SeriesReadService) private readonly series: SeriesReadService,
  ) {}

  @Route(getProgressOverviewRoute)
  @RequirePermission('progress:view', overviewResource)
  async overview(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(progressOverviewQuerySchema)) query: ProgressOverviewQuery,
  ): Promise<ProgressOverview> {
    return this.service.overview(principalOf(request), projectId, query.asOf);
  }

  @Route(getProgressSeriesRoute)
  @RequirePermission('progress:view', seriesResource)
  async sCurve(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(progressSeriesQuerySchema)) query: ProgressSeriesQuery,
  ): Promise<ProgressSeries> {
    const mayView = leafVisibilityOf(request);
    return this.series.series(principalOf(request), projectId, query.scope, mayView);
  }

  @Route(listProgressNodesRoute)
  @RequirePermission('progress:view', nodeListResource)
  async nodes(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(progressNodesQuerySchema)) query: ProgressNodesQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ProgressNodePage> {
    const mayView = leafVisibilityOf(request);
    const page = await this.service.nodes(principalOf(request), projectId, query, mayView);
    const { nextCursor, limit } = page.page;
    if (nextCursor !== null) {
      const path = listProgressNodesRoute.path.replace('{projectId}', projectId);
      reply.header('link', nextLink(path, { limit, parentId: query.parentId, cursor: nextCursor }));
    }
    return page;
  }
}
