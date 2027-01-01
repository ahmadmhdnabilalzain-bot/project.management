import { Controller, Inject, Param, Query, Req } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import {
  getRequestPrincipal,
  RequirePermission,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  getRegulationRoute,
  type RegulationEntry,
  regulationEntryIdSchema,
  regulationProjectParamSchema,
  type RegulationSearch,
  type SearchRegulationsQuery,
  searchRegulationsQuerySchema,
  searchRegulationsRoute,
} from './regulations.contract.js';
import { RegulationsService } from './regulations.service.js';

const projectPipe = new ZodValidationPipe(regulationProjectParamSchema);

/**
 * The project is the resource: the reference is read by the members of a project. It has no trade
 * and no area, so a role limited to some (a resident engineer) reads it too (RULINGS §15).
 */
const projectResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) return undefined;
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    resourceType: 'code_basis_reference',
    dimensions: 'none',
  };
};

/** HTTP transport for the reference of construction rules. Read only. */
@Controller()
export class RegulationsController {
  constructor(@Inject(RegulationsService) private readonly service: RegulationsService) {}

  @Route(searchRegulationsRoute)
  @RequirePermission('code_basis:view', projectResource)
  async search(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(searchRegulationsQuerySchema)) query: SearchRegulationsQuery,
  ): Promise<RegulationSearch> {
    return this.service.search(tenantOf(request), projectId, query);
  }

  @Route(getRegulationRoute)
  @RequirePermission('code_basis:view', projectResource)
  async entry(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('entryId', new ZodValidationPipe(regulationEntryIdSchema)) entryId: string,
  ): Promise<RegulationEntry> {
    const entry = await this.service.entry(tenantOf(request), projectId, entryId);
    if (!entry) throw new DomainError(PROBLEM_CODES.notFound, 404, 'No such entry.');
    return entry;
  }
}

function tenantOf(request: FastifyRequest): string {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return principal.tenantId;
}
