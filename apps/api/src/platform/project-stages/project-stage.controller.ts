import { Body, Controller, Headers, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, RequirePermission, type ResourceResolver } from '../authz/index.js';
import { DomainError } from '../errors/domain-error.js';
import { Route } from '../http/route.decorator.js';
import { ZodValidationPipe } from '../http/zod-validation.pipe.js';
import {
  type IdempotencyResult,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
} from '../idempotency/index.js';
import {
  type EarlyWorksRequest,
  earlyWorksRequestSchema,
  getStageRoute,
  markEarlyWorksRoute,
  openStageRequestSchema,
  type OpenStageRequest,
  openStageRoute,
  stageProjectParamSchema,
  type StageResponse,
} from './project-stage.contract.js';
import { ProjectStageService, type StageCaller } from './project-stage.service.js';

const projectPipe = new ZodValidationPipe(stageProjectParamSchema);

/** The project is the resource. */
const projectResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) return undefined;
  return { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
};

function callerOf(request: FastifyRequest): StageCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return { tenantId: principal.tenantId, userId: principal.userId };
}

function requiredKey(header: string | undefined): string {
  const key = parseIdempotencyKey(header, 'required');
  if (key === undefined) {
    throw new Error('A required idempotency key is never undefined.');
  }
  return key;
}

function send(reply: FastifyReply, { response, replayed }: IdempotencyResult): unknown {
  if (replayed) reply.header('idempotent-replayed', 'true');
  reply.status(response.status);
  return response.body;
}

/** HTTP transport for a project's stage (tender design section 2.1). */
@Controller()
export class ProjectStageController {
  constructor(@Inject(ProjectStageService) private readonly service: ProjectStageService) {}

  @Route(getStageRoute)
  @RequirePermission('project_stage:view', projectResource)
  get(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
  ): Promise<StageResponse> {
    return this.service.get(callerOf(request).tenantId, projectId);
  }

  @Route(openStageRoute)
  @HttpCode(200)
  @RequirePermission('project_stage:admin', projectResource)
  async open(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) header: string | undefined,
    @Body(new ZodValidationPipe(openStageRequestSchema)) body: OpenStageRequest,
  ): Promise<unknown> {
    const command = { caller: callerOf(request), projectId, key: requiredKey(header), body };
    return send(reply, await this.service.open(command));
  }

  @Route(markEarlyWorksRoute)
  @HttpCode(200)
  @RequirePermission('project_stage:admin', projectResource)
  async markEarlyWorks(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) header: string | undefined,
    @Body(new ZodValidationPipe(earlyWorksRequestSchema)) body: EarlyWorksRequest,
  ): Promise<unknown> {
    const command = { caller: callerOf(request), projectId, key: requiredKey(header), body };
    return send(reply, await this.service.markEarlyWorks(command));
  }
}
