import { Body, Controller, Headers, HttpCode, Inject, Param, Req } from '@nestjs/common';
import {
  createDistributionListRoute,
  type DistributionList,
  type DistributionLists,
  listDistributionListsRoute,
  PROBLEM_CODES,
  retireDistributionListRoute,
  type SaveDistributionList,
  saveDistributionListSchema,
  updateDistributionListRoute,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { recordRouteResource } from '../route-resource.js';
import { DistributionListService, type ListCaller } from './distribution-list.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const body = new ZodValidationPipe(saveDistributionListSchema);

function callerOf(request: FastifyRequest, projectId: string): ListCaller {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { tenantId, userId, orgId, projectId, scope };
}

@Controller()
export class DistributionListController {
  constructor(@Inject(DistributionListService) private readonly lists: DistributionListService) {}

  @Route(listDistributionListsRoute)
  @RequirePermission('transmittal:create', recordRouteResource('transmittal:create'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<DistributionLists> {
    return { data: await this.lists.list(callerOf(request, projectId)) };
  }

  @Route(createDistributionListRoute)
  @RequirePermission('transmittal:create', recordRouteResource('transmittal:create'))
  create(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(body) input: SaveDistributionList,
  ): Promise<DistributionList> {
    return this.lists.create(callerOf(request, projectId), input);
  }

  @Route(updateDistributionListRoute)
  @RequirePermission('transmittal:create', recordRouteResource('transmittal:create'))
  update(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('listId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(body) input: SaveDistributionList,
  ): Promise<DistributionList> {
    return this.lists.update(callerOf(request, projectId), id, parseIfMatch(ifMatch), input);
  }

  @Route(retireDistributionListRoute)
  @HttpCode(204)
  @RequirePermission('transmittal:create', recordRouteResource('transmittal:create'))
  retire(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('listId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<void> {
    return this.lists.retire(callerOf(request, projectId), id, parseIfMatch(ifMatch));
  }
}
