import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, RequirePermission, type ResourceResolver } from '../authz/index.js';
import { DomainError } from '../errors/domain-error.js';
import { Route } from '../http/route.decorator.js';
import { ZodValidationPipe } from '../http/zod-validation.pipe.js';
import { NUMBERING_ERROR_REASONS, NumberingError } from './numbering.errors.js';
import {
  getSchemeRoute,
  listSchemesRoute,
  type PreviewQuery,
  previewQuerySchema,
  type PreviewResponse,
  previewSchemeRoute,
  projectIdParamSchema,
  type SchemeListResponse,
  type SchemeResponse,
  seriesParamSchema,
  type SetSchemeRequest,
  setSchemeRequestSchema,
  setSchemeRoute,
} from './numbering-scheme.contract.js';
import { NumberingSchemeService, type SchemeCaller } from './numbering-scheme.service.js';

const projectPipe = new ZodValidationPipe(projectIdParamSchema);
const seriesPipe = new ZodValidationPipe(seriesParamSchema);

/** The project is the resource; the service narrows changes to its main contractor. */
const projectResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) return undefined;
  return { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
};

function callerOf(request: FastifyRequest): SchemeCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { tenantId, userId, orgId };
}

/** `If-Match: "3"`; `"0"` while the project has stored nothing for the series. */
function parseIfMatch(header: string | undefined): number {
  if (header === undefined) {
    throw new NumberingError(
      NUMBERING_ERROR_REASONS.preconditionRequired,
      'Send the If-Match header with the rowVersion you last read.',
    );
  }
  const match = /^"(0|[1-9][0-9]{0,9})"$/.exec(header.trim());
  if (match?.[1] === undefined) {
    throw new NumberingError(
      NUMBERING_ERROR_REASONS.ifMatchInvalid,
      'If-Match must be the rowVersion of the number pattern, for example "1".',
    );
  }
  return Number(match[1]);
}

const etag = (rowVersion: number): string => `"${String(rowVersion)}"`;

/** HTTP transport for a project's number patterns. */
@Controller()
export class NumberingSchemeController {
  constructor(@Inject(NumberingSchemeService) private readonly service: NumberingSchemeService) {}

  @Route(listSchemesRoute)
  @RequirePermission('drawing:view', projectResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
  ): Promise<SchemeListResponse> {
    return { items: await this.service.list(callerOf(request), projectId) };
  }

  @Route(getSchemeRoute)
  @RequirePermission('drawing:view', projectResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('series', seriesPipe) series: string,
  ): Promise<SchemeResponse> {
    const scheme = await this.service.get(callerOf(request), projectId, series);
    reply.header('etag', etag(scheme.rowVersion));
    return scheme;
  }

  @Route(setSchemeRoute)
  @RequirePermission('drawing:manage_register', projectResource)
  async set(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('series', seriesPipe) series: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(setSchemeRequestSchema)) body: SetSchemeRequest,
  ): Promise<SchemeResponse> {
    const scheme = await this.service.set(
      callerOf(request),
      projectId,
      series,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', etag(scheme.rowVersion));
    return scheme;
  }

  @Route(previewSchemeRoute)
  @RequirePermission('drawing:manage_register', projectResource)
  async preview(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('series', seriesPipe) series: string,
    @Query(new ZodValidationPipe(previewQuerySchema)) query: PreviewQuery,
  ): Promise<PreviewResponse> {
    return {
      nextNumber: await this.service.preview(callerOf(request), projectId, series, query),
    };
  }
}
